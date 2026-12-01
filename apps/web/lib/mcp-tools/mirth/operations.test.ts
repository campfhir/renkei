/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The generated tools' contract: a schema per operation built from its
 * own fields, exact request construction (path substitution, query
 * encoding, XML-by-staged-file / text / form / multipart bodies), registration by kind,
 * the exposure gate, and the destructive preview/confirm pair — driven
 * through registerOperationTools with a scripted runtime.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { MIRTH_OPERATIONS, MIRTH_PERMISSION_IDS } from '@renkei/connector-mirth';
import type { OperationSpec } from '@renkei/connector-mirth';
import type { MirthApiRequest } from '@/lib/mirth/service-client';
import {
  inputSchemaFor,
  multipartBody,
  registerOperationTools,
  requestFor,
  sampleArgsFor,
  type OperationRuntime,
} from './operations';
import { PLAIN_ID_ARGS, REF_ARGS } from './resolve';
import { memoryXmlFiles, type MemoryXmlFiles } from './memory-xml-files';

type Handler = (args: Record<string, unknown>) => Promise<{
  content: { text: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}>;

const INSTANCE_ID = '11111111-2222-4333-8444-555555555555';

const byTool = (tool: string): OperationSpec => {
  const found = MIRTH_OPERATIONS.find((operation) => operation.tool === tool);
  if (!found) throw new Error(`no operation ${tool}`);
  return found;
};

describe('inputSchemaFor', () => {
  it('requires instanceId and path params, makes query params optional, and types them', () => {
    const schema = inputSchemaFor(byTool('delete_message'));
    expect(
      schema.safeParse({ instanceId: INSTANCE_ID, channelId: 'c1', messageId: 5 }).success
    ).toBe(true);
    expect(
      schema.safeParse({ instanceId: INSTANCE_ID, channelId: 'c1', messageId: '5' }).success
    ).toBe(false);
    expect(schema.safeParse({ instanceId: INSTANCE_ID, channelId: 'c1' }).success).toBe(false);
    // metaDataId is a connector reference: an int id, or a connector name.
    expect(
      schema.safeParse({ instanceId: INSTANCE_ID, channelId: 'c1', messageId: 5, metaDataId: true })
        .success
    ).toBe(false);
    expect(
      schema.safeParse({
        instanceId: INSTANCE_ID,
        channelId: 'c1',
        messageId: 5,
        metaDataId: 'To Lab',
      }).success
    ).toBe(true);
    expect(
      schema.safeParse({ instanceId: INSTANCE_ID, channelId: 'c1', messageId: 5, metaDataId: 1 })
        .success
    ).toBe(true);
  });

  it('validates enums, repeatable enums and required query params', () => {
    const events = inputSchemaFor(byTool('count_events'));
    expect(events.safeParse({ instanceId: INSTANCE_ID, levels: ['ERROR'] }).success).toBe(true);
    expect(events.safeParse({ instanceId: INSTANCE_ID, levels: 'ERROR' }).success).toBe(false);
    expect(events.safeParse({ instanceId: INSTANCE_ID, outcome: 'MAYBE' }).success).toBe(false);

    const property = inputSchemaFor(byTool('get_server_property'));
    expect(property.safeParse({ instanceId: INSTANCE_ID, group: 'core', name: 'x' }).success).toBe(
      true
    );
    expect(property.safeParse({ instanceId: INSTANCE_ID, group: 'core' }).success).toBe(false);
  });

  it('requires a body document where the operation needs one, and form fields where it takes a form', () => {
    const alert = inputSchemaFor(byTool('create_alert'));
    expect(alert.safeParse({ instanceId: INSTANCE_ID }).success).toBe(false);
    // The document is the id of the staged file that holds it, never the XML itself.
    expect(alert.safeParse({ instanceId: INSTANCE_ID, alertModelFileId: 'f1' }).success).toBe(true);
    expect(alert.safeParse({ instanceId: INSTANCE_ID, alertModel: '<alertModel/>' }).success).toBe(
      false
    );

    const enabled = inputSchemaFor(byTool('set_channels_enabled'));
    expect(
      enabled.safeParse({ instanceId: INSTANCE_ID, channelId: ['a'], enabled: true }).success
    ).toBe(true);
    expect(enabled.safeParse({ instanceId: INSTANCE_ID, channelId: ['a'] }).success).toBe(false);
  });

  it('accepts the sample arguments of every operation', () => {
    for (const operation of MIRTH_OPERATIONS) {
      const parsed = inputSchemaFor(operation).safeParse(sampleArgsFor(operation));
      expect({ tool: operation.tool, ok: parsed.success }).toEqual({
        tool: operation.tool,
        ok: true,
      });
    }
  });
});

describe('requestFor', () => {
  it('fills the path, encodes once, and forwards only the query params given', () => {
    const built = requestFor(byTool('delete_message'), {
      instanceId: INSTANCE_ID,
      channelId: 'a b',
      messageId: 5,
      metaDataId: 0,
    });
    expect(built).toEqual({
      ok: true,
      request: { method: 'DELETE', path: '/channels/a%20b/messages/5', query: { metaDataId: 0 } },
    });
  });

  it('sends the XML document its staged file held, with the XML content type', () => {
    const built = requestFor(
      byTool('update_code_template'),
      { instanceId: INSTANCE_ID, codeTemplateId: 't1', override: true, codeTemplateFileId: 'f1' },
      { codeTemplate: '<codeTemplate/>' }
    );
    expect(built).toEqual({
      ok: true,
      request: {
        method: 'PUT',
        path: '/codeTemplates/t1',
        query: { override: true },
        body: '<codeTemplate/>',
        contentType: 'application/xml',
      },
    });
  });

  it('sends plain-text bodies as text/plain and refuses a missing required body', () => {
    const built = requestFor(byTool('set_user_password'), {
      instanceId: INSTANCE_ID,
      userId: 3,
      password: 'pw',
    });
    expect(built.ok && built.request).toEqual({
      method: 'PUT',
      path: '/users/3/password',
      body: 'pw',
      contentType: 'text/plain',
    });
    const missing = requestFor(byTool('set_user_password'), { instanceId: INSTANCE_ID, userId: 3 });
    expect(missing).toEqual({ ok: false, error: 'password is required.' });
  });

  it('encodes form bodies with repeated keys', () => {
    const built = requestFor(byTool('set_channels_initial_state'), {
      instanceId: INSTANCE_ID,
      channelId: ['a', 'b'],
      initialState: 'STOPPED',
    });
    expect(built.ok && built.request).toEqual({
      method: 'POST',
      path: '/channels/_setInitialState',
      body: 'channelId=a&channelId=b&initialState=STOPPED',
      contentType: 'application/x-www-form-urlencoded',
    });
  });

  it('builds multipart bodies from the parts given', () => {
    const built = requestFor(
      byTool('bulk_update_channel_groups'),
      { instanceId: INSTANCE_ID, override: true, channelGroupsFileId: 'f1' },
      { channelGroups: '<set/>' }
    );
    expect(built.ok).toBe(true);
    const request = (built as { request: MirthApiRequest }).request;
    expect(request.contentType).toMatch(/^multipart\/form-data; boundary=renkei-/);
    expect(request.body).toContain('Content-Disposition: form-data; name="channelGroups"');
    expect(request.body).toContain('<set/>');
    expect(request.body).not.toContain('removedChannelGroupIds');
    expect(request.query).toEqual({ override: true });
  });

  it('refuses a required document that no staged file was given for, by its argument', () => {
    expect(
      requestFor(byTool('update_code_template'), { instanceId: INSTANCE_ID, codeTemplateId: 't1' })
    ).toEqual({ ok: false, error: 'codeTemplateFileId is required.' });
    expect(requestFor(byTool('bulk_update_channel_groups'), { instanceId: INSTANCE_ID })).toEqual({
      ok: false,
      error: 'channelGroupsFileId is required.',
    });
  });

  it('asks a JSON read for XML only when the caller wants the file', () => {
    const json = requestFor(byTool('get_user'), { instanceId: INSTANCE_ID, userIdOrName: 'ada' });
    expect(json.ok && json.request.accept).toBeUndefined();
    const xml = requestFor(byTool('get_user'), {
      instanceId: INSTANCE_ID,
      userIdOrName: 'ada',
      format: 'xml',
    });
    expect(xml.ok && xml.request.accept).toBe('application/xml');
  });

  it('lays a multipart body out per RFC 7578', () => {
    const { body, contentType } = multipartBody([{ name: 'a', value: '<x/>' }], 'B');
    expect(contentType).toBe('multipart/form-data; boundary=B');
    expect(body).toBe(
      '--B\r\nContent-Disposition: form-data; name="a"\r\nContent-Type: application/xml\r\n\r\n<x/>\r\n--B--\r\n'
    );
  });
});

describe('registerOperationTools', () => {
  let calls: { instanceId: string; request: MirthApiRequest }[];
  let answer: { status: number; contentType: string | null; body: string };
  let refusal: string | null;
  let scratch: MemoryXmlFiles;

  const runtime = (): OperationRuntime => ({
    async call(instanceId, _what, request) {
      calls.push({ instanceId, request });
      if (answer.status >= 400) return { ok: false, message: `Mirth answered ${answer.status}` };
      return { ok: true, response: answer };
    },
    async exposureRefusal() {
      return refusal;
    },
    async instanceName() {
      return 'Prod';
    },
    xmlFiles: scratch,
    maxChars: 1_000,
  });

  function register(granted: readonly string[]): Map<string, Handler> {
    const handlers = new Map<string, Handler>();
    const server = {
      registerTool: (name: string, _config: unknown, handler: Handler) => {
        handlers.set(name, handler);
      },
    } as unknown as McpServer;
    registerOperationTools(server, runtime(), new Set(granted));
    return handlers;
  }
  const ALL = [...MIRTH_PERMISSION_IDS];

  beforeEach(() => {
    calls = [];
    answer = { status: 200, contentType: 'application/json', body: '{"list":""}' };
    refusal = null;
    scratch = memoryXmlFiles();
  });

  it('registers one tool per granted operation, and a pair per destructive one', () => {
    const serverReads = [...register(['server.read']).keys()];
    expect(serverReads).toContain('mirth_get_server_version');
    expect(serverReads).not.toContain('mirth_update_alert');
    expect(serverReads).not.toContain('mirth_get_alerts');
    expect(serverReads).toHaveLength(
      MIRTH_OPERATIONS.filter((o) => o.permission === 'server.read').length
    );

    const everything = [...register(ALL).keys()];
    expect(everything).toContain('mirth_delete_alert_preview');
    expect(everything).toContain('mirth_delete_alert_confirm');
    expect(everything).not.toContain('mirth_delete_alert');
    const destructive = MIRTH_OPERATIONS.filter((o) => o.kind === 'destructive').length;
    expect(everything).toHaveLength(MIRTH_OPERATIONS.length + destructive);
  });

  it('runs a read operation and pretty-prints a JSON answer', async () => {
    answer = { status: 200, contentType: 'application/json', body: '{"map":{"entry":[]}}' };
    const result = await register(ALL).get('mirth_get_user_preferences')!({
      instanceId: INSTANCE_ID,
      userId: 7,
      name: ['a', 'b'],
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe('{\n  "map": {\n    "entry": []\n  }\n}');
    expect(calls).toEqual([
      {
        instanceId: INSTANCE_ID,
        request: { method: 'GET', path: '/users/7/preferences', query: { name: ['a', 'b'] } },
      },
    ]);
  });

  it('gates an operation on its permission before building anything', async () => {
    refusal = '"Edit alerts" is not enabled';
    const result = await register(ALL).get('mirth_update_alert')!({
      instanceId: INSTANCE_ID,
      alertId: 'a1',
      alertModelFileId: 'f1',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('"Edit alerts" is not enabled');
    expect(calls).toEqual([]);
  });

  it('sends the document in the staged file a write names', async () => {
    scratch.put('f1', 'Queue alert.xml', '<alertModel><id>a1</id></alertModel>');
    answer = { status: 204, contentType: null, body: '' };
    const result = await register(ALL).get('mirth_update_alert')!({
      instanceId: INSTANCE_ID,
      alertId: 'a1',
      alertModelFileId: 'f1',
    });
    expect(result.isError).toBeUndefined();
    expect(calls).toEqual([
      {
        instanceId: INSTANCE_ID,
        request: {
          method: 'PUT',
          path: '/alerts/a1',
          body: '<alertModel><id>a1</id></alertModel>',
          contentType: 'application/xml',
        },
      },
    ]);
  });

  it('sends nothing when the staged file is missing or is not XML, and says which argument', async () => {
    const tools = register(ALL);
    const missing = await tools.get('mirth_update_alert')!({
      instanceId: INSTANCE_ID,
      alertId: 'a1',
      alertModelFileId: 'nope',
    });
    expect(missing.content[0].text).toBe('alertModelFileId: No staged file has that id.');
    scratch.put('f2', 'alert.json', '{"alertModel":{}}');
    const json = await tools.get('mirth_update_alert')!({
      instanceId: INSTANCE_ID,
      alertId: 'a1',
      alertModelFileId: 'f2',
    });
    expect(json.content[0].text).toBe('alertModelFileId: "alert.json" is not an XML document.');
    expect(calls).toEqual([]);
  });

  it('stages an XML answer as a file and answers its id, whatever its length', async () => {
    const xml = `<user><id>7</id>${'<x/>'.repeat(5_000)}</user>`;
    answer = { status: 200, contentType: 'application/xml', body: xml };
    const result = await register(ALL).get('mirth_get_user')!({
      instanceId: INSTANCE_ID,
      userIdOrName: 'ada',
      format: 'xml',
    });
    expect(result.content[0].text).toContain('One user staged as "One user.xml" — file file-1');
    expect(result.content[0].text).not.toContain('<user>');
    expect(scratch.files.get('file-1')?.content).toBe(xml);
    expect(calls[0]?.request.accept).toBe('application/xml');
  });

  it('always stages the answer of a route that only speaks XML', async () => {
    answer = { status: 200, contentType: 'application/xml', body: '<serverConfiguration/>' };
    const result = await register(ALL).get('mirth_get_server_configuration')!({
      instanceId: INSTANCE_ID,
    });
    expect(result.content[0].text).toContain('file file-1');
    expect(scratch.files.get('file-1')?.content).toBe('<serverConfiguration/>');
  });

  it('previews a destructive operation on a card and runs it on confirm', async () => {
    const tools = register(ALL);
    const preview = await tools.get('mirth_delete_alert_preview')!({
      instanceId: INSTANCE_ID,
      alertId: 'a1',
    });
    expect(preview.structuredContent).toMatchObject({
      kind: 'issue',
      title: 'Delete an alert',
      subtitle: 'Prod · Delete an alert',
      confirmTool: 'mirth_delete_alert_confirm',
      confirmArgs: { instanceId: INSTANCE_ID, alertId: 'a1' },
    });
    // The card names the alert (or says "An alert"); it never shows the id.
    expect(JSON.stringify(preview.structuredContent?.fields)).toContain('An alert');
    expect(JSON.stringify(preview.structuredContent?.fields)).not.toContain('a1"');
    expect(calls).toEqual([]);

    answer = { status: 204, contentType: null, body: '' };
    const confirmed = await tools.get('mirth_delete_alert_confirm')!({
      instanceId: INSTANCE_ID,
      alertId: 'a1',
    });
    expect(confirmed.content[0].text).toBe('Done (Mirth answered 204).');
    expect(calls).toEqual([
      { instanceId: INSTANCE_ID, request: { method: 'DELETE', path: '/alerts/a1' } },
    ]);
  });

  it('names the staged document on a destructive card and links to it, without drawing the XML', async () => {
    scratch.put('f1', 'backup.xml', '<serverConfiguration><channels/></serverConfiguration>');
    const preview = await register(ALL).get('mirth_restore_server_configuration_preview')!({
      instanceId: INSTANCE_ID,
      serverConfigurationFileId: 'f1',
    });
    const fields = preview.structuredContent?.fields;
    expect(fields).toContainEqual({
      label: 'serverConfiguration',
      value: 'backup.xml (54 characters)',
      link: { href: 'https://renkei.example/api/sandbox/files/f1', label: 'Open backup.xml' },
    });
    expect(JSON.stringify(fields)).not.toContain('<serverConfiguration>');
    expect(calls).toEqual([]);
  });

  it('phrases an upstream failure as an error', async () => {
    answer = { status: 403, contentType: null, body: '' };
    const result = await register(ALL).get('mirth_get_system_info')!({
      instanceId: INSTANCE_ID,
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('Mirth answered 403');
  });
});

describe('requestFor, on the wire', () => {
  it("sends a parameter under its wire name and dates in Mirth's Calendar form", () => {
    const built = requestFor(byTool('count_events'), {
      instanceId: INSTANCE_ID,
      levels: ['ERROR', 'WARNING'],
      startDate: '2026-09-01T00:00:00Z',
      endDate: '2026-09-02',
    });
    expect(built).toEqual({
      ok: true,
      request: {
        method: 'GET',
        path: '/events/count',
        query: {
          level: ['ERROR', 'WARNING'],
          startDate: '2026-09-01T00:00:00.000+0000',
          endDate: '2026-09-02T00:00:00.000+0000',
        },
        accept: 'text/plain',
      },
    });
  });

  it('refuses a date it cannot read, in the schema and in the request', () => {
    const schema = inputSchemaFor(byTool('count_events'));
    expect(schema.safeParse({ instanceId: INSTANCE_ID, startDate: 'last tuesday' }).success).toBe(
      false
    );
    expect(schema.safeParse({ instanceId: INSTANCE_ID, startDate: '2026-09-01' }).success).toBe(
      true
    );
    expect(
      requestFor(byTool('count_events'), { instanceId: INSTANCE_ID, endDate: 'soon' })
    ).toEqual({ ok: false, error: 'endDate must be an ISO 8601 date-time.' });
  });
});

describe('xml-value bodies', () => {
  it('sends a string→string map as the XStream map Mirth reads', () => {
    const built = requestFor(byTool('audit_accessed_phi_message'), {
      instanceId: INSTANCE_ID,
      auditMessageAttributesMap: { channel: 'ADT In', patient: 'a<b&c' },
    });
    expect(built).toEqual({
      ok: true,
      request: {
        method: 'POST',
        path: '/channels/_auditAccessedPHIMessage',
        body:
          '<map><entry><string>channel</string><string>ADT In</string></entry>' +
          '<entry><string>patient</string><string>a&lt;b&amp;c</string></entry></map>',
        contentType: 'application/xml',
      },
    });
  });

  it('sends nothing for an optional map left out, and refuses a required string left out', () => {
    expect(requestFor(byTool('audit_export_messages'), { instanceId: INSTANCE_ID })).toEqual({
      ok: true,
      request: { method: 'POST', path: '/channels/_auditExportMessages' },
    });
    expect(requestFor(byTool('uninstall_extension'), { instanceId: INSTANCE_ID })).toEqual({
      ok: false,
      error: 'extensionPath is required.',
    });
  });

  it('sends a string as the XStream string Mirth reads', () => {
    const built = requestFor(byTool('uninstall_extension'), {
      instanceId: INSTANCE_ID,
      extensionPath: '/opt/mirth/extensions/x',
    });
    expect(built).toEqual({
      ok: true,
      request: {
        method: 'POST',
        path: '/extensions/_uninstall',
        body: '<string>/opt/mirth/extensions/x</string>',
        contentType: 'application/xml',
      },
    });
    const schema = inputSchemaFor(byTool('audit_accessed_phi_message'));
    expect(
      schema.safeParse({ instanceId: INSTANCE_ID, auditMessageAttributesMap: { a: 'b' } }).success
    ).toBe(true);
    expect(
      schema.safeParse({ instanceId: INSTANCE_ID, auditMessageAttributesMap: ['a=b'] }).success
    ).toBe(false);
  });
});

describe('reference arguments in the operation table', () => {
  it('lists every id-shaped parameter as a reference or as a plain identifier', () => {
    for (const operation of MIRTH_OPERATIONS) {
      const names = [
        ...operation.params.map((param) => param.name),
        ...(operation.body?.kind === 'form' ? operation.body.fields.map((f) => f.name) : []),
        ...(operation.body?.kind === 'multipart' ? operation.body.parts.map((p) => p.name) : []),
      ];
      for (const name of names) {
        if (!/Ids?$/.test(name)) continue;
        expect({
          tool: operation.tool,
          name,
          known: name in REF_ARGS || PLAIN_ID_ARGS.has(name),
        }).toEqual({ tool: operation.tool, name, known: true });
      }
    }
  });

  it('lets every reference parameter be a name in the generated schema', () => {
    for (const operation of MIRTH_OPERATIONS) {
      const schema = inputSchemaFor(operation);
      for (const param of operation.params) {
        if (!(param.name in REF_ARGS)) continue;
        const field = schema.shape[param.name];
        const accepts =
          field.safeParse('Some Name').success || field.safeParse(['Some Name']).success;
        expect({ tool: operation.tool, param: param.name, accepts }).toEqual({
          tool: operation.tool,
          param: param.name,
          accepts: true,
        });
      }
    }
  });
});
