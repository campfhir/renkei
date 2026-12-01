/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The Mirth tools' contract at the model boundary. Since the Mirth worker
 * owns the login and every request on the caller's own credentials, what
 * these tools own is what this suite pins: faithful forwarding of the
 * caller's target and the exact REST route, the unwrapping of Mirth's
 * XStream-flavoured JSON into readable lines, the mapping of worker and
 * upstream refusals onto model-readable messages, the per-instance
 * LLM-exposure gates (act and destructive opt-ins), the shaped
 * registration, the destructive classification of generic requests, and
 * the preview/confirm cards.
 */

jest.mock('@/lib/mirth/service-client', () => ({
  mirthApi: jest.fn(),
}));
jest.mock('@/lib/phi-access', () => ({
  ...jest.requireActual<typeof import('@/lib/phi-access')>('@/lib/phi-access'),
  recordPhiAccess: jest.fn().mockResolvedValue(true),
}));

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { MIRTH_PERMISSION_IDS } from '@renkei/connector-mirth';
import type {
  InstanceConnection,
  MirthInstanceSummary,
  MirthPermission,
} from '@renkei/connector-mirth';
import { registerMirthTools, type MirthToolExposure } from './index';
import { NO_SUCH_INSTANCE } from './mirth-auth';
import type { MirthAuth } from './mirth-auth';
import { PLAIN_ID_ARGS, REF_ARGS, type Directory } from './resolve';
import type { MCPToolContext } from '../common';
import { memoryXmlFiles, type MemoryXmlFiles } from './memory-xml-files';
import { isXmlArg } from './staged-xml';

const { mirthApi } = jest.requireMock<{ mirthApi: jest.Mock }>('@/lib/mirth/service-client');
const { recordPhiAccess } = jest.requireMock<{ recordPhiAccess: jest.Mock }>('@/lib/phi-access');

type Handler = (args: Record<string, unknown>) => Promise<{
  content: { text: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}>;

const INSTANCE_ID = '11111111-2222-3333-4444-555555555555';
const TARGET = { subject: 'auth0|alice', instanceId: INSTANCE_ID };

function contextOf(): MCPToolContext {
  return { subject: 'auth0|alice' } as unknown as MCPToolContext;
}

function summary(): MirthInstanceSummary {
  return {
    id: INSTANCE_ID,
    name: 'Prod',
    environment: 'prod',
    baseUrl: 'https://mirth.example:8443',
    tlsVerify: true,
    hasCustomCa: false,
    allowInsecureHttp: false,
    enabled: true,
  };
}

const ALL: MirthPermission[] = [...MIRTH_PERMISSION_IDS];
const READS: MirthPermission[] = ALL.filter((id) => id.endsWith('.read'));

function connectionOf(permissions: MirthPermission[] = ALL): InstanceConnection {
  return { username: 'alice', permissions };
}

function authOf(connection: InstanceConnection): MirthAuth {
  return {
    kind: 'user',
    target() {
      return { subject: 'auth0|alice' };
    },
    async listConnected() {
      return [{ instance: summary(), connection }];
    },
    async connection(instanceId: string) {
      if (instanceId !== INSTANCE_ID) return NO_SUCH_INSTANCE;
      return connection;
    },
  };
}

/** A fixed directory so names resolve without the worker: c1/c9 are channels, a1 an alert, t1 a template. */
const directory: Directory = {
  async entries(_instanceId, kind) {
    switch (kind) {
      case 'channel':
        return [
          { id: 'c1', name: 'ADT In' },
          { id: 'c9', name: 'Nine' },
        ];
      case 'alert':
        return [{ id: 'a1', name: 'Queue alert' }];
      case 'code_template':
        return [{ id: 't1', name: 'Helpers' }];
      case 'connector':
        return [
          { id: '0', name: 'sourceConnector' },
          { id: '1', name: 'To Lab' },
        ];
      case 'user':
        return [{ id: '7', name: 'alice' }];
      default:
        return [];
    }
  },
};

/** The scratch space of the registration under test: what a tool staged, what a test put there. */
let scratch: MemoryXmlFiles;

function register(
  connection: InstanceConnection = connectionOf(),
  exposure: MirthToolExposure = { permissions: connection.permissions }
): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;
  registerMirthTools(server, contextOf(), authOf(connection), exposure, {
    directory,
    xmlFiles: scratch,
  });
  return handlers;
}

const textOf = (result: { content: { text: string }[] }): string => result.content[0]?.text ?? '';

const answer = (status: number, body: unknown, contentType = 'application/json') => ({
  ok: true as const,
  val: { status, contentType, body: typeof body === 'string' ? body : JSON.stringify(body) },
});

const opError = (type: string, message?: string, status = 400) => ({
  ok: false as const,
  err: { kind: 'op' as const, type, message, status },
});

beforeEach(() => {
  jest.clearAllMocks();
  scratch = memoryXmlFiles();
});

describe('registration shape', () => {
  it('mounts only the tools whose permission the caller holds somewhere', () => {
    const readOnly = [...register(connectionOf(READS)).keys()];
    expect(readOnly).toContain('mirth_list_channels');
    expect(readOnly).toContain('mirth_get_server_version');
    expect(readOnly).not.toContain('mirth_deploy_channels');
    expect(readOnly).not.toContain('mirth_update_alert');
    expect(readOnly).not.toContain('mirth_delete_channel_preview');

    const deployer = [
      ...register(connectionOf([...READS, 'channels.deploy']), {
        permissions: [...READS, 'channels.deploy'],
      }).keys(),
    ];
    expect(deployer).toContain('mirth_deploy_channels');
    expect(deployer).toContain('mirth_control_channels');
    expect(deployer).not.toContain('mirth_import_channel');
    expect(deployer).not.toContain('mirth_set_channels_enabled');
    expect(deployer).not.toContain('mirth_delete_channel_preview');

    const all = [...register().keys()];
    expect(all).toContain('mirth_delete_channel_confirm');
    expect(all).toContain('mirth_remove_messages_confirm');
    expect(all).toContain('mirth_delete_alert_confirm');
    expect(all).toContain('mirth_restore_server_configuration_preview');
    expect(all).not.toContain('mirth_api_request');
    expect(all).not.toContain('mirth_api_get');
  });

  it('always mounts the instance list and the lookups', () => {
    const none = [...register(connectionOf([]), { permissions: [] }).keys()];
    expect(none).toEqual(['mirth_list_instances', 'mirth_resolve_ids', 'mirth_resolve_names']);
  });
});

describe('mirth_list_instances', () => {
  it('lists the connected instances with environment, id and exposure', async () => {
    const result = await register().get('mirth_list_instances')!({});
    expect(textOf(result)).toContain('Prod [prod] — id ' + INSTANCE_ID);
    expect(textOf(result)).toContain('connected as alice');
    expect(textOf(result)).toContain(
      'permissions: channels: read, edit, deploy, delete; messages: read, send, delete'
    );
  });
});

describe('mirth_list_channels', () => {
  it('merges idsAndNames with dashboard statuses, marking undeployed channels', async () => {
    mirthApi
      .mockResolvedValueOnce(
        answer(200, {
          map: { entry: [{ string: ['c1', 'ADT In'] }, { string: ['c2', 'Lab Out'] }] },
        })
      )
      .mockResolvedValueOnce(
        answer(200, {
          list: {
            dashboardStatus: {
              channelId: 'c1',
              name: 'ADT In',
              state: 'STARTED',
              deployedRevisionDelta: 2,
              statistics: {
                map: {
                  entry: [
                    { string: 'RECEIVED', long: 10 },
                    { string: 'ERROR', long: 1 },
                  ],
                },
              },
            },
          },
        })
      );
    const result = await register().get('mirth_list_channels')!({ instanceId: INSTANCE_ID });
    expect(result.isError).toBeUndefined();
    const text = textOf(result);
    expect(text).toContain('2 channel(s)');
    expect(text).toContain(
      'ADT In — id c1 — STARTED — 2 undeployed revision(s) — received 10, error 1'
    );
    expect(text).toContain('Lab Out — id c2 — UNDEPLOYED');

    expect(mirthApi).toHaveBeenNthCalledWith(1, TARGET, {
      method: 'GET',
      path: '/channels/idsAndNames',
      query: undefined,
    });
    expect(mirthApi).toHaveBeenNthCalledWith(2, TARGET, {
      method: 'GET',
      path: '/channels/statuses',
      query: { includeUndeployed: true },
    });
  });

  it('filters by a name fragment', async () => {
    mirthApi
      .mockResolvedValueOnce(
        answer(200, {
          map: { entry: [{ string: ['c1', 'ADT In'] }, { string: ['c2', 'Lab Out'] }] },
        })
      )
      .mockResolvedValueOnce(answer(200, { list: '' }));
    const result = await register().get('mirth_list_channels')!({
      instanceId: INSTANCE_ID,
      nameContains: 'lab',
    });
    expect(textOf(result)).toContain('1 channel(s)');
    expect(textOf(result)).not.toContain('ADT In');
  });
});

describe('mirth_get_channel', () => {
  it('stages the export form as a file and answers its id, not the document', async () => {
    const xml = `<channel><id>c1</id><name>ADT In</name>${'<step/>'.repeat(20_000)}</channel>`;
    mirthApi.mockResolvedValueOnce(answer(200, xml, 'application/xml'));
    const result = await register().get('mirth_get_channel')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      format: 'xml',
    });
    expect(textOf(result)).toContain('Channel "ADT In" staged as "ADT In.xml" — file file-1');
    expect(textOf(result)).not.toContain('<channel>');
    // Whole, however long: nothing is clipped on the way to the file.
    expect(scratch.files.get('file-1')).toEqual({ filename: 'ADT In.xml', content: xml });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels/c1',
      accept: 'application/xml',
    });
  });

  it('summarizes the connectors', async () => {
    mirthApi.mockResolvedValueOnce(
      answer(200, {
        channel: {
          id: 'c1',
          name: 'ADT In',
          revision: 7,
          sourceConnector: {
            name: 'sourceConnector',
            transportName: 'TCP Listener',
            properties: { a: 1 },
          },
          destinationConnectors: {
            connector: [
              { name: 'To Lab', transportName: 'Channel Writer', metaDataId: 1, enabled: true },
              { name: 'Archive', transportName: 'File Writer', metaDataId: 2, enabled: false },
            ],
          },
          preprocessingScript: 'return message;',
        },
      })
    );
    const text = textOf(
      await register().get('mirth_get_channel')!({ instanceId: INSTANCE_ID, channelId: 'c1' })
    );
    expect(text).toContain('ADT In — id c1 — revision 7');
    expect(text).toContain('Source: sourceConnector (TCP Listener)');
    expect(text).toContain('To Lab (Channel Writer) — metaDataId 1 — enabled');
    expect(text).toContain('Archive (File Writer) — metaDataId 2 — disabled');
  });
});

describe('names in place of ids', () => {
  it('accepts an instance by environment label and a channel by name, and hands the handler ids', async () => {
    mirthApi.mockResolvedValueOnce(
      answer(200, '<channel><id>c1</id></channel>', 'application/xml')
    );
    const result = await register().get('mirth_get_channel')!({
      instanceId: 'prod',
      channelId: 'adt in',
      format: 'xml',
    });
    expect(result.isError).toBeUndefined();
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels/c1',
      accept: 'application/xml',
    });
  });

  it('resolves a connector by name on the channel named in the same call', async () => {
    mirthApi.mockResolvedValueOnce(answer(204, ''));
    await register().get('mirth_control_connector')!({
      instanceId: INSTANCE_ID,
      channelId: 'ADT In',
      metaDataId: 'To Lab',
      action: 'stop',
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'POST',
      path: '/channels/c1/connector/1/_stop',
      query: { returnErrors: true },
    });
  });

  it('refuses an unknown name before any call, listing what exists', async () => {
    const result = await register().get('mirth_channel_status')!({
      instanceId: INSTANCE_ID,
      channelId: 'Radiology',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      'No channel named "Radiology" on this instance. Known: "ADT In", "Nine".'
    );
    expect(mirthApi).not.toHaveBeenCalled();
  });

  it('looks ids and names up explicitly in both directions', async () => {
    const tools = register();
    const ids = await tools.get('mirth_resolve_ids')!({
      instanceId: INSTANCE_ID,
      kind: 'channel',
      names: ['ADT In', 'nine', 'Radiology'],
    });
    expect(ids.isError).toBeUndefined();
    expect(textOf(ids)).toBe(
      'ADT In = c1\nnine = c9 (Nine)\nRadiology: No channel named "Radiology" on this instance. Known: "ADT In", "Nine".'
    );
    const names = await tools.get('mirth_resolve_names')!({
      instanceId: INSTANCE_ID,
      kind: 'connector',
      channelId: 'ADT In',
      ids: [0, '1', '5'],
    });
    expect(textOf(names)).toBe('0 = sourceConnector\n1 = To Lab\n5 = (no such connector)');
  });
});

describe('mirth_test_connector', () => {
  const channelXml =
    '<channel version="4.5.2"><id>c1</id><name>ADT In</name>' +
    '<sourceConnector><metaDataId>0</metaDataId><name>sourceConnector</name>' +
    '<properties class="com.mirth.connect.connectors.tcp.TcpReceiverProperties" version="4.5.2"><listenerConnectorProperties><port>6661</port></listenerConnectorProperties></properties>' +
    '<transportName>TCP Listener</transportName><enabled>true</enabled></sourceConnector>' +
    '<destinationConnectors><connector><metaDataId>1</metaDataId><name>To Lab</name>' +
    '<properties class="com.mirth.connect.connectors.tcp.TcpDispatcherProperties" version="4.5.2"><remoteAddress>lab</remoteAddress><remotePort>8888</remotePort></properties>' +
    '<transportName>TCP Sender</transportName><enabled>true</enabled></connector>' +
    '<connector><metaDataId>2</metaDataId><name>Drop</name>' +
    '<properties class="com.mirth.connect.connectors.file.FileDispatcherProperties" version="4.5.2"><scheme>FILE</scheme><host>/out</host></properties>' +
    '<transportName>File Writer</transportName><enabled>true</enabled></connector>' +
    '</destinationConnectors></channel>';
  const verdict = (type: string, message: string) =>
    answer(200, { 'com.mirth.connect.util.ConnectionTestResponse': { type, message } });

  it("posts the named connector's properties to its test route and reads the verdict", async () => {
    mirthApi
      .mockResolvedValueOnce(answer(200, channelXml, 'application/xml'))
      .mockResolvedValueOnce(verdict('SUCCESS', 'Successfully connected to host: lab:8888'));
    const result = await register().get('mirth_test_connector')!({
      instanceId: INSTANCE_ID,
      channelId: 'ADT In',
      metaDataId: 'To Lab',
    });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(
      'Connection test on channel "ADT In" (id c1):\n' +
        'destination 1 "To Lab" (TCP Sender): SUCCESS trying to open a TCP connection to lab:8888 — Successfully connected to host: lab:8888'
    );
    expect(mirthApi).toHaveBeenNthCalledWith(1, TARGET, {
      method: 'GET',
      path: '/channels/c1',
      accept: 'application/xml',
    });
    expect(mirthApi).toHaveBeenNthCalledWith(2, TARGET, {
      method: 'POST',
      path: '/connectors/tcp/_testConnection',
      query: { channelId: 'c1', channelName: 'ADT In' },
      body: '<com.mirth.connect.connectors.tcp.TcpDispatcherProperties version="4.5.2"><remoteAddress>lab</remoteAddress><remotePort>8888</remotePort></com.mirth.connect.connectors.tcp.TcpDispatcherProperties>',
      contentType: 'application/xml',
      accept: 'application/json',
    });
  });

  it('tests every testable connector when none is named, and says which have no test', async () => {
    mirthApi
      .mockResolvedValueOnce(answer(200, channelXml, 'application/xml'))
      .mockResolvedValueOnce(verdict('TIME_OUT', 'Timed out connecting to lab:8888'))
      .mockResolvedValueOnce(verdict('FAILURE', 'Directory /out does not exist'));
    const result = await register().get('mirth_test_connector')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
    });
    expect(result.isError).toBeUndefined();
    expect(textOf(result).split('\n')).toEqual([
      'Connection tests on channel "ADT In" (id c1) — 2 of 3 connector(s) testable:',
      'source "sourceConnector" (TCP Listener): not testable — Mirth has no connection test for a TCP Listener (it offers one for TCP Sender, HTTP Sender, Web Service Sender, File Reader, File Writer and Document Writer).',
      'destination 1 "To Lab" (TCP Sender): TIMED OUT trying to open a TCP connection to lab:8888 — Timed out connecting to lab:8888',
      'destination 2 "Drop" (File Writer): FAILED trying to write to /out — Directory /out does not exist',
    ]);
    expect(mirthApi).toHaveBeenCalledTimes(3);
    expect(mirthApi).toHaveBeenNthCalledWith(
      3,
      TARGET,
      expect.objectContaining({ path: '/connectors/file/_testWrite' })
    );
  });

  it('refuses a connector Mirth cannot test, and one the channel does not have, before posting', async () => {
    const tools = register();
    mirthApi.mockResolvedValueOnce(answer(200, channelXml, 'application/xml'));
    const listener = await tools.get('mirth_test_connector')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      metaDataId: 0,
    });
    expect(listener.isError).toBe(true);
    expect(textOf(listener)).toContain(
      'source "sourceConnector" (TCP Listener): Mirth has no connection test for a TCP Listener'
    );

    mirthApi.mockResolvedValueOnce(answer(200, channelXml, 'application/xml'));
    const missing = await tools.get('mirth_test_connector')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      metaDataId: 7,
    });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toBe(
      'Channel "ADT In" has no connector 7; it has source "sourceConnector" (TCP Listener), destination 1 "To Lab" (TCP Sender), destination 2 "Drop" (File Writer).'
    );
    expect(mirthApi).toHaveBeenCalledTimes(2);
  });

  it('phrases an upstream failure of the test itself', async () => {
    mirthApi
      .mockResolvedValueOnce(answer(200, channelXml, 'application/xml'))
      .mockResolvedValueOnce(answer(500, 'boom', 'text/plain'));
    const result = await register().get('mirth_test_connector')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      metaDataId: 1,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      'Mirth answered 500 trying to test destination 1 "To Lab" (TCP Sender): boom'
    );
  });

  it('requires only the channel read permission', () => {
    expect([...register(connectionOf(READS)).keys()]).toContain('mirth_test_connector');
    expect([
      ...register(connectionOf(['messages.read']), { permissions: ['messages.read'] }).keys(),
    ]).not.toContain('mirth_test_connector');
  });
});

describe('refusals', () => {
  it('phrases worker refusals and upstream verdicts for the model', async () => {
    const tools = register();
    mirthApi.mockResolvedValueOnce(opError('not_connected', undefined, 403));
    expect(textOf(await tools.get('mirth_server_info')!({ instanceId: INSTANCE_ID }))).toBe(
      NO_SUCH_INSTANCE
    );

    mirthApi.mockResolvedValueOnce(opError('login_failed', 'rejected', 403));
    expect(textOf(await tools.get('mirth_server_info')!({ instanceId: INSTANCE_ID }))).toContain(
      'rejected your stored credentials'
    );

    mirthApi.mockResolvedValueOnce({ ok: false, err: { kind: 'unconfigured' } });
    expect(textOf(await tools.get('mirth_server_info')!({ instanceId: INSTANCE_ID }))).toContain(
      'not configured on this deployment'
    );

    mirthApi.mockResolvedValueOnce(answer(403, ''));
    expect(textOf(await tools.get('mirth_server_info')!({ instanceId: INSTANCE_ID }))).toContain(
      'does not have permission'
    );

    mirthApi.mockResolvedValueOnce(answer(500, 'boom'));
    const failed = await tools.get('mirth_server_info')!({ instanceId: INSTANCE_ID });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toContain('Mirth answered 500');
  });
});

describe('permission gates', () => {
  it('refuses a tool whose permission this instance lacks, naming it, before any call', async () => {
    // Registered because the union says deploy is held somewhere; this
    // instance's own connection does not grant it.
    const tools = register(connectionOf(READS), { permissions: [...READS, 'channels.deploy'] });
    const result = await tools.get('mirth_deploy_channels')!({
      instanceId: INSTANCE_ID,
      channelIds: ['c1'],
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      '"Deploy and control channels" is not enabled for this Mirth instance — it can be enabled per instance on the Connectors page in Renkei.'
    );
    expect(mirthApi).not.toHaveBeenCalled();
  });

  it('gates the confirm half of a permanent operation too', async () => {
    const tools = register(connectionOf(READS), { permissions: ALL });
    const result = await tools.get('mirth_delete_channel_confirm')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
    });
    expect(textOf(result)).toContain('"Delete channels" is not enabled');
    expect(mirthApi).not.toHaveBeenCalled();
  });

  it('gates a lookup on the read permission of its kind', async () => {
    const tools = register(connectionOf(['channels.read']), { permissions: ['channels.read'] });
    const users = await tools.get('mirth_resolve_ids')!({
      instanceId: INSTANCE_ID,
      kind: 'user',
      names: ['alice'],
    });
    expect(textOf(users)).toContain('"Read users" is not enabled');
    const channels = await tools.get('mirth_resolve_ids')!({
      instanceId: INSTANCE_ID,
      kind: 'channel',
      names: ['ADT In'],
    });
    expect(textOf(channels)).toBe('ADT In = c1');
  });

  it('refuses an unknown instance by name before any call, naming what is connected', async () => {
    const result = await register().get('mirth_control_channels')!({
      instanceId: 'qa',
      action: 'stop',
      channelIds: ['c1'],
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      'No connected Mirth instance is called "qa". Connected: Prod [prod].'
    );
    expect(mirthApi).not.toHaveBeenCalled();
  });
});

describe('channel control', () => {
  it('deploys per channel with returnErrors and reports per id', async () => {
    mirthApi
      .mockResolvedValueOnce(answer(204, ''))
      .mockResolvedValueOnce(answer(500, 'no such channel'));
    const result = await register().get('mirth_deploy_channels')!({
      instanceId: INSTANCE_ID,
      channelIds: ['c1', 'c9'],
    });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('1/2 succeeded');
    expect(textOf(result)).toContain('c1: ok');
    expect(textOf(result)).toContain('c9: Mirth answered 500');
    expect(mirthApi).toHaveBeenNthCalledWith(1, TARGET, {
      method: 'POST',
      path: '/channels/c1/_deploy',
      query: { returnErrors: true },
    });
  });

  it('redeploys everything on all: true', async () => {
    mirthApi.mockResolvedValueOnce(answer(204, ''));
    await register().get('mirth_deploy_channels')!({ instanceId: INSTANCE_ID, all: true });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'POST',
      path: '/channels/_redeployAll',
      query: { returnErrors: true },
    });
  });

  it('maps control actions onto their routes', async () => {
    mirthApi.mockResolvedValue(answer(204, ''));
    await register().get('mirth_control_channels')!({
      instanceId: INSTANCE_ID,
      action: 'halt',
      channelIds: ['c1'],
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'POST',
      path: '/channels/c1/_halt',
      query: { returnErrors: true },
    });
  });
});

describe('mirth_import_channel', () => {
  it('updates an existing id with override and creates a new one', async () => {
    const tools = register();
    mirthApi
      .mockResolvedValueOnce(answer(200, { map: { entry: [{ string: ['c1', 'ADT In'] }] } }))
      .mockResolvedValueOnce(answer(200, 'true', 'text/plain'));
    const xml = '<channel version="4.5.2"><id>c1</id><name>ADT In</name></channel>';
    scratch.put('f1', 'ADT In.xml', xml);
    const updated = await tools.get('mirth_import_channel')!({
      instanceId: INSTANCE_ID,
      channelFileId: 'f1',
    });
    expect(textOf(updated)).toContain('Channel c1 updated');
    expect(mirthApi).toHaveBeenNthCalledWith(2, TARGET, {
      method: 'PUT',
      path: '/channels/c1',
      query: { override: true },
      body: xml,
      contentType: 'application/xml',
      accept: 'text/plain',
    });

    mirthApi
      .mockResolvedValueOnce(answer(200, { map: '' }))
      .mockResolvedValueOnce(answer(200, 'true', 'text/plain'));
    const created = await tools.get('mirth_import_channel')!({
      instanceId: INSTANCE_ID,
      channelFileId: 'f1',
    });
    expect(textOf(created)).toContain('Channel c1 created');
    expect(mirthApi).toHaveBeenNthCalledWith(
      4,
      TARGET,
      expect.objectContaining({ method: 'POST', path: '/channels' })
    );
  });

  it('refuses a staged document without an id, by its filename', async () => {
    const tools = register();
    scratch.put('f1', 'draft.xml', '<channel/>');
    const result = await tools.get('mirth_import_channel')!({
      instanceId: INSTANCE_ID,
      channelFileId: 'f1',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('"draft.xml" must be a <channel> document with an <id> element.');
    expect(mirthApi).not.toHaveBeenCalled();
  });

  it('refuses a file id nothing is staged under, and a file that is not XML', async () => {
    const tools = register();
    const missing = await tools.get('mirth_import_channel')!({
      instanceId: INSTANCE_ID,
      channelFileId: 'nope',
    });
    expect(textOf(missing)).toBe('No staged file has that id.');
    scratch.put('f2', 'channel.json', '{"channel":{}}');
    const json = await tools.get('mirth_import_channel')!({
      instanceId: INSTANCE_ID,
      channelFileId: 'f2',
    });
    expect(textOf(json)).toBe('"channel.json" is not an XML document.');
    expect(mirthApi).not.toHaveBeenCalled();
  });

  it('round-trips: the file a read staged is the file an import sends', async () => {
    const tools = register();
    const xml = '<channel version="4.5.2"><id>c1</id><name>ADT In</name></channel>';
    mirthApi
      .mockResolvedValueOnce(answer(200, xml, 'application/xml'))
      .mockResolvedValueOnce(answer(200, { map: { entry: [{ string: ['c1', 'ADT In'] }] } }))
      .mockResolvedValueOnce(answer(200, 'true', 'text/plain'));
    await tools.get('mirth_get_channel')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      format: 'xml',
    });
    const saved = await tools.get('mirth_import_channel')!({
      instanceId: INSTANCE_ID,
      channelFileId: 'file-1',
    });
    expect(textOf(saved)).toContain('Channel c1 updated');
    expect(mirthApi).toHaveBeenNthCalledWith(3, TARGET, expect.objectContaining({ body: xml }));
  });
});

describe('messages', () => {
  it('forwards search filters as Mirth query parameters', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, { list: '' }));
    await register().get('mirth_search_messages')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      status: ['ERROR'],
      startDate: '2026-09-01T00:00:00Z',
      textSearch: 'PID',
      limit: 5,
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels/c1/messages',
      query: {
        status: ['ERROR'],
        startDate: '2026-09-01T00:00:00.000+0000',
        textSearch: 'PID',
        includeContent: false,
        limit: 5,
      },
    });
  });

  it('serializes metadata filters into the column/operator/value strings Mirth parses', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, { list: '' }));
    await register().get('mirth_search_messages')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      metadataFilters: [
        { column: 'CHANNEL_NAME', operator: '=', value: 'Errors - Collector' },
        { column: 'ERROR', operator: 'CONTAINS', value: 'timeout', caseInsensitive: true },
        { column: 'ATTEMPTS', operator: '>', value: 3 },
      ],
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels/c1/messages',
      query: {
        includeContent: false,
        limit: 20,
        metaDataSearch: ['CHANNEL_NAME = Errors - Collector', 'ATTEMPTS > 3'],
        metaDataCaseInsensitiveSearch: ['ERROR CONTAINS timeout'],
      },
    });
  });

  it('forwards metadata filters to mirth_count_messages and reads the count back', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, 7));
    const result = await register().get('mirth_count_messages')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      metadataFilters: [{ column: 'ATTEMPTS', operator: '>=', value: 3 }],
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels/c1/messages/count',
      query: { metaDataSearch: ['ATTEMPTS >= 3'] },
    });
    expect(textOf(result)).toBe('7 message(s) match.');
  });

  it('sends a message as raw text with destination and sourceMap query params', async () => {
    mirthApi.mockResolvedValueOnce(answer(204, ''));
    await register().get('mirth_send_message')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      content: 'MSH|^~\\&|',
      destinationMetaDataIds: [1],
      sourceMap: { source: 'renkei' },
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'POST',
      path: '/channels/c1/messages',
      query: { destinationMetaDataId: ['1'], sourceMapEntry: ['source=renkei'] },
      body: 'MSH|^~\\&|',
      contentType: 'text/plain',
    });
  });

  it('refuses a filterless bulk reprocess', async () => {
    const result = await register().get('mirth_reprocess_messages')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
    });
    expect(result.isError).toBe(true);
    expect(mirthApi).not.toHaveBeenCalled();
  });
});

describe('configuration map', () => {
  it('merges changes into the current map and PUTs the XML form', async () => {
    mirthApi
      .mockResolvedValueOnce(
        answer(200, {
          map: {
            entry: [
              {
                string: 'keep',
                'com.mirth.connect.util.ConfigurationProperty': { value: '1', comment: 'kept' },
              },
              { string: 'drop', 'com.mirth.connect.util.ConfigurationProperty': { value: 'x' } },
            ],
          },
        })
      )
      .mockResolvedValueOnce(answer(204, ''));
    const result = await register().get('mirth_set_configuration_map')!({
      instanceId: INSTANCE_ID,
      entries: { drop: null, added: { value: 'a<b', comment: 'new' } },
    });
    expect(textOf(result)).toContain('removed drop');
    expect(textOf(result)).toContain('added = a<b');
    const put = mirthApi.mock.calls[1][1];
    expect(put.method).toBe('PUT');
    expect(put.path).toBe('/server/configurationMap');
    expect(put.contentType).toBe('application/xml');
    expect(put.body).toBe(
      '<map><entry><string>keep</string><com.mirth.connect.util.ConfigurationProperty><value>1</value><comment>kept</comment></com.mirth.connect.util.ConfigurationProperty></entry>' +
        '<entry><string>added</string><com.mirth.connect.util.ConfigurationProperty><value>a&lt;b</value><comment>new</comment></com.mirth.connect.util.ConfigurationProperty></entry></map>'
    );
  });
});

describe('destructive cards', () => {
  it('previews a channel deletion with its name and confirms through DELETE', async () => {
    const tools = register();
    mirthApi.mockResolvedValueOnce(answer(200, { map: { entry: [{ string: ['c1', 'ADT In'] }] } }));
    const preview = await tools.get('mirth_delete_channel_preview')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
    });
    expect(preview.structuredContent).toMatchObject({
      kind: 'issue',
      title: 'Delete channel ADT In permanently',
      confirmTool: 'mirth_delete_channel_confirm',
      confirmArgs: { instanceId: INSTANCE_ID, channelId: 'c1' },
    });

    mirthApi.mockResolvedValueOnce(answer(204, ''));
    const confirmed = await tools.get('mirth_delete_channel_confirm')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
    });
    expect(textOf(confirmed)).toBe('Channel c1 deleted.');
    expect(mirthApi).toHaveBeenLastCalledWith(TARGET, { method: 'DELETE', path: '/channels/c1' });
  });

  it('previews a message purge with the count, and confirms with the right route', async () => {
    const tools = register();
    mirthApi.mockResolvedValueOnce(answer(200, '42', 'text/plain'));
    const preview = await tools.get('mirth_remove_messages_preview')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      all: true,
      clearStatistics: true,
    });
    expect(preview.structuredContent).toMatchObject({ title: 'Remove every message permanently' });

    mirthApi.mockResolvedValueOnce(answer(204, ''));
    await tools.get('mirth_remove_messages_confirm')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      all: true,
      clearStatistics: true,
    });
    expect(mirthApi).toHaveBeenLastCalledWith(TARGET, {
      method: 'DELETE',
      path: '/channels/c1/messages/_removeAll',
      query: { restartRunningChannels: true, clearStatistics: true },
    });

    mirthApi.mockResolvedValueOnce(answer(204, ''));
    await tools.get('mirth_remove_messages_confirm')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      status: ['ERROR'],
    });
    expect(mirthApi).toHaveBeenLastCalledWith(TARGET, {
      method: 'DELETE',
      path: '/channels/c1/messages',
      query: { status: ['ERROR'] },
    });
  });
});

describe('events', () => {
  it("filters on Mirth's singular level key and sends dates in its Calendar form", async () => {
    mirthApi.mockResolvedValueOnce(
      answer(200, {
        list: {
          serverEvent: [
            {
              id: 41,
              eventTime: { time: 1756684800000, timezone: 'UTC' },
              level: 'ERROR',
              name: 'Deploy channel',
              outcome: 'FAILURE',
              userId: 1,
              ipAddress: '10.0.0.5',
              attributes: { entry: [{ string: ['channel', 'ADT In'] }] },
            },
          ],
        },
      })
    );
    const result = await register().get('mirth_list_events')!({
      instanceId: INSTANCE_ID,
      levels: ['ERROR'],
      startDate: '2026-09-01T00:00:00Z',
      endDate: '2026-09-02T00:00:00+02:00',
      limit: 10,
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/events',
      query: {
        level: ['ERROR'],
        startDate: '2026-09-01T00:00:00.000+0000',
        endDate: '2026-09-01T22:00:00.000+0000',
        limit: 10,
      },
    });
    expect(textOf(result)).toContain('#41');
    expect(textOf(result)).toContain('ERROR Deploy channel — FAILURE');
  });
});

describe('statistics', () => {
  it('shown as a chart, hands the thread the counts by channel name, the busiest first', async () => {
    mirthApi.mockResolvedValueOnce(
      answer(200, {
        list: {
          channelStatistics: [
            { channelId: 'c1', received: 120, sent: 118, error: 0 },
            { channelId: 'c9', received: 900, sent: 880, error: 6 },
          ],
        },
      })
    );
    const result = await register().get('mirth_show_statistics')!({ instanceId: INSTANCE_ID });
    expect(result.isError).toBeUndefined();
    const chart = result.structuredContent?.chart;
    expect(chart).toMatchObject({
      kind: 'horizontal-bar',
      title: 'Messages by channel',
      columns: ['Channel', 'Received', 'Sent', 'Errored'],
      x: 'Channel',
      series: ['Received', 'Sent', 'Errored'],
      note: expect.stringMatching(/^Mirth · Prod · read /),
    });
    // The busier channel first, each by its name.
    expect((chart as { rows: unknown[][] }).rows.map((row) => row[1])).toEqual([900, 120]);
    expect(textOf(result)).toContain('2 row(s) from Mirth instance "Prod"');
  });

  it('shown as a chart, an instance with no statistics shows nothing and says so', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, { list: { channelStatistics: [] } }));
    const result = await register().get('mirth_show_statistics')!({ instanceId: INSTANCE_ID });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('No statistics were returned.');
  });

  it("filters channels on Mirth's singular channelId key", async () => {
    mirthApi.mockResolvedValueOnce(answer(200, { list: { channelStatistics: [] } }));
    await register().get('mirth_channel_statistics')!({
      instanceId: INSTANCE_ID,
      channelIds: ['c1', 'c9'],
    });
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels/statistics',
      query: { channelId: ['c1', 'c9'], includeUndeployed: true, aggregateStats: true },
    });
  });
});

describe('names in place of ids', () => {
  /** Every registered tool's input schema, by tool name. */
  function schemas(): Map<string, z.ZodObject<Record<string, z.ZodTypeAny>>> {
    const found = new Map<string, z.ZodObject<Record<string, z.ZodTypeAny>>>();
    const server = {
      registerTool: (name: string, config: { inputSchema?: unknown }) => {
        if (config.inputSchema instanceof z.ZodObject) found.set(name, config.inputSchema);
      },
    } as unknown as McpServer;
    registerMirthTools(
      server,
      contextOf(),
      authOf(connectionOf()),
      { permissions: ALL },
      { directory }
    );
    return found;
  }

  it('lists every id-shaped argument as a reference or as a plain identifier', () => {
    for (const [tool, schema] of schemas()) {
      for (const field of Object.keys(schema.shape)) {
        if (!/Ids?$/.test(field)) continue;
        // A staged file's id names a file in the scratch space, nothing in Mirth.
        if (isXmlArg(field)) continue;
        expect({ tool, field, known: field in REF_ARGS || PLAIN_ID_ARGS.has(field) }).toEqual({
          tool,
          field,
          known: true,
        });
      }
    }
  });

  it('lets every reference argument be a name, so resolution can run at all', () => {
    for (const [tool, schema] of schemas()) {
      for (const [field, fieldSchema] of Object.entries(schema.shape)) {
        if (!(field in REF_ARGS)) continue;
        const asName = fieldSchema.safeParse('Some Name').success;
        const asNames = fieldSchema.safeParse(['Some Name']).success;
        expect({ tool, field, acceptsName: asName || asNames }).toEqual({
          tool,
          field,
          acceptsName: true,
        });
      }
    }
  });

  it('resolves a username on the events filter and connector names on the message filter', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, { list: '' }));
    await register().get('mirth_list_events')!({ instanceId: INSTANCE_ID, userId: 'alice' });
    expect(mirthApi).toHaveBeenLastCalledWith(TARGET, {
      method: 'GET',
      path: '/events',
      query: { userId: 7, limit: 50 },
    });

    mirthApi.mockResolvedValueOnce(answer(200, { list: '' }));
    await register().get('mirth_search_messages')!({
      instanceId: INSTANCE_ID,
      channelId: 'ADT In',
      includedMetaDataId: ['To Lab', 0],
    });
    // Not the LAST call: a search is followed by Mirth's own PHI audit POST.
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels/c1/messages',
      query: { includedMetaDataId: ['1', '0'], includeContent: false, limit: 20 },
    });
  });
});

describe('PHI access trail', () => {
  const PHI_MESSAGE = {
    message: {
      messageId: 4711,
      receivedDate: { time: 1_700_000_000_000 },
      processed: true,
      connectorMessages: {
        entry: [
          {
            int: 0,
            connectorMessage: {
              metaDataId: 0,
              connectorName: 'Source',
              status: 'SENT',
              sendAttempts: 1,
              raw: { dataType: 'HL7V2', content: 'MSH|^~\\&|LAB||PID|1||123^^^MRN||DOE^JANE' },
            },
          },
        ],
      },
    },
  };

  it('records exactly one event for a message read — ids only, never content — and tells Mirth', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, PHI_MESSAGE));
    mirthApi.mockResolvedValueOnce(answer(204, ''));
    const result = await register().get('mirth_get_message')!({
      instanceId: INSTANCE_ID,
      channelId: 'ADT In',
      messageId: 4711,
    });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('DOE^JANE');

    expect(recordPhiAccess).toHaveBeenCalledTimes(1);
    const [event] = recordPhiAccess.mock.calls[0] as [Record<string, unknown>];
    expect(event).toEqual({
      subject: 'auth0|alice',
      agentId: null,
      connector: 'mirth',
      instanceId: INSTANCE_ID,
      action: 'read',
      toolName: 'mirth_get_message',
      channelId: 'c1',
      messageId: '4711',
    });
    expect(JSON.stringify(event)).not.toContain('DOE');
    expect(JSON.stringify(event)).not.toContain('MSH');

    // Mirth's own event log hears about it too: the accessed-PHI route,
    // with the ids as audit attributes.
    expect(mirthApi).toHaveBeenLastCalledWith(TARGET, {
      method: 'POST',
      path: '/channels/_auditAccessedPHIMessage',
      body: '<map><entry><string>channelId</string><string>c1</string></entry><entry><string>messageId</string><string>4711</string></entry><entry><string>tool</string><string>mirth_get_message</string></entry></map>',
      contentType: 'application/xml',
    });
  });

  it('a search records one search event (the channel, never the text searched) and the queried-PHI audit', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, { list: '' }));
    mirthApi.mockResolvedValueOnce(answer(204, ''));
    await register().get('mirth_search_messages')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      textSearch: 'DOE^JANE',
    });
    expect(recordPhiAccess).toHaveBeenCalledTimes(1);
    const [event] = recordPhiAccess.mock.calls[0] as [Record<string, unknown>];
    expect(event).toMatchObject({
      action: 'search',
      toolName: 'mirth_search_messages',
      channelId: 'c1',
    });
    expect(JSON.stringify(event)).not.toContain('DOE');
    expect(mirthApi).toHaveBeenLastCalledWith(
      TARGET,
      expect.objectContaining({ method: 'POST', path: '/channels/_auditQueriedPHIMessage' })
    );
  });

  it('the read is still returned when Mirth refuses the audit event', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, PHI_MESSAGE));
    mirthApi.mockResolvedValueOnce(opError('unreachable', 'no route', 502));
    const result = await register().get('mirth_get_message')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      messageId: 4711,
    });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('Message #4711');
    expect(recordPhiAccess).toHaveBeenCalledTimes(1);
  });

  it('a failed read records nothing', async () => {
    mirthApi.mockResolvedValueOnce(answer(404, 'no such message'));
    const result = await register().get('mirth_get_message')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      messageId: 1,
    });
    expect(result.isError).toBe(true);
    expect(recordPhiAccess).not.toHaveBeenCalled();
  });

  it('the generated message tools record too: attachments and exports, by id', async () => {
    mirthApi.mockResolvedValueOnce(answer(200, { list: '' }));
    mirthApi.mockResolvedValueOnce(answer(204, ''));
    await register().get('mirth_get_message_attachments')!({
      instanceId: INSTANCE_ID,
      channelId: 'c1',
      messageId: 9,
    });
    expect(recordPhiAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        connector: 'mirth',
        action: 'read',
        toolName: 'mirth_get_message_attachments',
        channelId: 'c1',
        messageId: 9,
      })
    );
    // A status-only tool (counting) is not a PHI read: nothing recorded.
    recordPhiAccess.mockClear();
    mirthApi.mockResolvedValueOnce(answer(200, 3));
    await register().get('mirth_count_messages')!({ instanceId: INSTANCE_ID, channelId: 'c1' });
    expect(recordPhiAccess).not.toHaveBeenCalled();
  });
});

describe('alerts, readably', () => {
  const COLLECTOR = 'c9';
  const alertModel = (overrides: Record<string, unknown>) => ({
    id: 'a1',
    name: 'Queue alert',
    enabled: true,
    trigger: {
      alertChannels: {
        newChannelSource: false,
        newChannelDestination: false,
        enabledChannels: { string: 'c1' },
        disabledChannels: null,
        partialChannels: null,
      },
      errorEventTypes: { errorEventType: 'ANY' },
      regex: null,
    },
    actionGroups: {
      alertActionGroup: {
        actions: { alertAction: { protocol: 'Channel', recipient: COLLECTOR } },
        subject: 'Lab error',
        template: 'channel: ${channelName}',
      },
    },
    ...overrides,
  });

  it('mirth_get_alert reads one alert as a person would, naming channels and connectors', async () => {
    mirthApi.mockResolvedValueOnce(
      answer(200, {
        alertModel: alertModel({
          trigger: {
            alertChannels: {
              newChannelSource: true,
              newChannelDestination: false,
              enabledChannels: { string: 'c1' },
              disabledChannels: null,
              partialChannels: {
                entry: {
                  string: 'c9',
                  alertConnectors: {
                    enabledConnectors: { int: 1 },
                    disabledConnectors: { int: 0, null: null },
                  },
                },
              },
            },
            errorEventTypes: { errorEventType: 'ANY' },
            regex: 'timeout',
          },
        }),
      })
    );
    const text = textOf(
      await register().get('mirth_get_alert')!({ instanceId: INSTANCE_ID, alertId: 'Queue alert' })
    );
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/alerts/a1',
      accept: 'application/json',
    });
    expect(text).toContain('Queue alert — id a1 — enabled');
    expect(text).toContain('Trigger: any error matching /timeout/');
    expect(text).toContain('Watches 1 whole channel(s):\n  - ADT In (c1)');
    expect(text).toContain('Nine (c9) — connector 1 "To Lab" only');
    expect(text).toContain(
      'Channels created after this alert was saved: watched (source connector only).'
    );
    expect(text).toContain('  - Channel: Nine (c9)');
    expect(text).toContain('  Subject: Lab error');
    expect(text).toContain('  Template:\n    channel: ${channelName}');
  });

  it('mirth_get_alert stages the XML export form as a file', async () => {
    mirthApi.mockResolvedValueOnce(
      answer(200, '<alertModel><id>a1</id><name>Queue alert</name></alertModel>', 'application/xml')
    );
    const text = textOf(
      await register().get('mirth_get_alert')!({
        instanceId: INSTANCE_ID,
        alertId: 'a1',
        format: 'xml',
      })
    );
    expect(text).toContain('Alert "Queue alert" staged as "Queue alert.xml" — file file-1');
    expect(scratch.files.get('file-1')?.content).toBe(
      '<alertModel><id>a1</id><name>Queue alert</name></alertModel>'
    );
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/alerts/a1',
      accept: 'application/xml',
    });
  });

  it('mirth_alert_coverage names the channels no enabled alert watches, then the watched ones', async () => {
    mirthApi
      .mockResolvedValueOnce(
        answer(200, {
          list: {
            alertModel: [
              alertModel({}),
              alertModel({
                id: 'a2',
                name: 'Catch-all (off)',
                enabled: false,
                trigger: {
                  alertChannels: {
                    newChannelSource: true,
                    newChannelDestination: true,
                    enabledChannels: null,
                    disabledChannels: null,
                    partialChannels: null,
                  },
                  errorEventTypes: { errorEventType: 'ANY' },
                },
              }),
            ],
          },
        })
      )
      .mockResolvedValueOnce(
        answer(200, {
          list: { dashboardStatus: { channelId: 'c1', name: 'ADT In', state: 'STARTED' } },
        })
      );
    const text = textOf(
      await register().get('mirth_alert_coverage')!({
        instanceId: INSTANCE_ID,
        recipientChannelId: 'Nine',
      })
    );
    expect(mirthApi).toHaveBeenNthCalledWith(1, TARGET, {
      method: 'GET',
      path: '/alerts',
      query: undefined,
    });
    expect(text).toContain(
      '1 alert(s) counted (1 left out: disabled, or not sending to Nine (c9)); 2 channel(s)'
    );
    expect(text).toContain('Watched by none of them — 1 channel(s):\n  Nine — id c9 — UNDEPLOYED');
    expect(text).toContain(
      'Watched — 1 channel(s):\n  ADT In — id c1 — STARTED — Queue alert (whole channel)'
    );
  });

  it('mirth_alert_coverage counts a disabled catch-all when asked, as a new-channel watch', async () => {
    mirthApi
      .mockResolvedValueOnce(
        answer(200, {
          list: {
            alertModel: alertModel({
              enabled: false,
              trigger: {
                alertChannels: { newChannelSource: true, newChannelDestination: true },
                errorEventTypes: { errorEventType: 'ANY' },
              },
            }),
          },
        })
      )
      .mockResolvedValueOnce(answer(200, { list: '' }));
    const text = textOf(
      await register().get('mirth_alert_coverage')!({
        instanceId: INSTANCE_ID,
        includeDisabledAlerts: true,
        show: 'unwatched',
      })
    );
    expect(text).toContain('Watched by none of them — 0 channel(s).');
    expect(text).not.toContain('Watched — ');
  });

  it('mirth_channels_writing_to finds the Channel Writer destinations aimed at a channel', async () => {
    mirthApi.mockResolvedValueOnce(
      answer(200, {
        list: {
          channel: [
            {
              id: 'c1',
              name: 'ADT In',
              destinationConnectors: {
                connector: [
                  {
                    name: 'To collector',
                    transportName: 'Channel Writer',
                    metaDataId: 2,
                    enabled: false,
                    properties: { channelId: 'c9' },
                  },
                  { name: 'Archive', transportName: 'File Writer', metaDataId: 3, properties: {} },
                ],
              },
            },
            {
              id: 'c9',
              name: 'Nine',
              destinationConnectors: {
                connector: {
                  name: 'Elsewhere',
                  transportName: 'Channel Writer',
                  metaDataId: 1,
                  properties: { channelId: 'none' },
                },
              },
            },
          ],
        },
      })
    );
    const text = textOf(
      await register().get('mirth_channels_writing_to')!({
        instanceId: INSTANCE_ID,
        channelId: 'Nine',
      })
    );
    expect(mirthApi).toHaveBeenCalledWith(TARGET, {
      method: 'GET',
      path: '/channels',
      query: undefined,
    });
    expect(text).toContain('1 destination(s) write to Nine (c9):');
    expect(text).toContain(
      '  ADT In — id c1 — destination 2 "To collector" (Channel Writer, disabled)'
    );
    expect(text).not.toContain('Elsewhere');
  });
});

describe('mirth_find_channels_by_endpoint', () => {
  const definitions = {
    list: {
      channel: [
        {
          id: 'c1',
          name: 'ADT In',
          sourceConnector: {
            name: 'sourceConnector',
            transportName: 'TCP Listener',
            properties: { listenerConnectorProperties: { host: '0.0.0.0', port: '6661' } },
          },
          destinationConnectors: {
            connector: {
              name: 'To Epic',
              transportName: 'TCP Sender',
              metaDataId: 1,
              properties: { remoteAddress: 'localhost', remotePort: '8888' },
            },
          },
        },
        {
          id: 'c9',
          name: 'Nine',
          sourceConnector: {
            name: 'sourceConnector',
            transportName: 'JavaScript Reader',
            properties: { script: 'return;' },
          },
          destinationConnectors: { connector: [] },
        },
      ],
    },
  };
  const statuses = {
    list: { dashboardStatus: { channelId: 'c1', name: 'ADT In', state: 'STARTED' } },
  };

  it('finds the channel sending to localhost:8888 and shows the connector that does', async () => {
    mirthApi
      .mockResolvedValueOnce(answer(200, definitions))
      .mockResolvedValueOnce(answer(200, statuses));
    const text = textOf(
      await register().get('mirth_find_channels_by_endpoint')!({
        instanceId: INSTANCE_ID,
        host: 'localhost:8888',
      })
    );
    expect(mirthApi).toHaveBeenNthCalledWith(1, TARGET, {
      method: 'GET',
      path: '/channels',
      query: undefined,
    });
    expect(text).toBe(
      '1 channel(s), 1 connector(s) match host localhost:8888:\n' +
        'ADT In — id c1 — STARTED\n' +
        '  destination 1 "To Epic": TCP Sender → localhost:8888'
    );
  });

  it('says plainly when nothing matches', async () => {
    mirthApi
      .mockResolvedValueOnce(answer(200, definitions))
      .mockResolvedValueOnce(answer(200, statuses));
    const text = textOf(
      await register().get('mirth_find_channels_by_endpoint')!({
        instanceId: INSTANCE_ID,
        port: 9999,
        role: 'source',
      })
    );
    expect(text).toContain('No connector matches port 9999, sources only.');
  });
});
