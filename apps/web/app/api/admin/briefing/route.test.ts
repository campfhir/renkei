/**
 * The organization's briefing settings, read and written through the
 * route the admin Briefings page calls, on a test database.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/chat/models', () => ({ listChatModels: jest.fn(async () => []) }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { useTestDataStore } from '@renkei/db/testing';
import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import { getOrgSettings, invalidateSettingsCache } from '@renkei/settings';
import { GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);
const { recordAuditEvent: mockAudit } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);

const { listChatModels: mockModels } = jest.requireMock<{ listChatModels: jest.Mock }>(
  '@/lib/chat/models'
);

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  invalidateSettingsCache();
  mockCheckAccess.mockResolvedValue({
    subject: 'operator@example.com',
    roles: ['renkei-operator'],
  });
});

afterEach(() => {
  invalidateSettingsCache();
});

const put = (body: unknown) =>
  PUT(
    new NextRequest('http://test.local/api/admin/briefing', {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  );
const stored = async () => {
  const settings = await getOrgSettings();
  if (!settings.ok) throw new Error('settings unreadable');
  return settings.val;
};

describe('GET /api/admin/briefing', () => {
  it('starts on, every connector read with its built-in words', async () => {
    const view = await (await GET()).json();
    expect(view.enabled).toBe(true);
    expect(view.connectors.map((connector: { key: string }) => connector.key).sort()).toEqual(
      Object.keys(CONNECTOR_SUMMARIES).sort()
    );
    const jira = view.connectors.find((connector: { key: string }) => connector.key === 'jira');
    expect(jira).toMatchObject({
      allowed: true,
      lookFor: null,
      builtInLookFor: CONNECTOR_SUMMARIES.jira.lookFor,
    });
  });

  it('refuses someone who is not an operator', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await put({ enabled: false })).status).toBe(401);
  });
});

describe('PUT /api/admin/briefing', () => {
  it('turns briefings off for everyone, and says so in the audit trail', async () => {
    const response = await put({ enabled: false });
    expect(response.status).toBe(200);
    expect((await response.json()).enabled).toBe(false);
    expect((await stored()).briefingEnabled).toBe(false);
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'briefing_settings.updated',
        details: { changed: { enabled: { from: true, to: false } } },
      })
    );
  });

  it('keeps a connector out, and gives another the organization’s own words', async () => {
    await put({
      connectors: { jira: { allowed: false }, zoom: { lookFor: '  Only decisions.  ' } },
    });
    expect((await stored()).briefingConnectors).toEqual({
      jira: { allowed: false, lookFor: null },
      zoom: { allowed: true, lookFor: 'Only decisions.' },
    });
  });

  it('one connector changed leaves another’s rule as it was', async () => {
    await put({ connectors: { jira: { allowed: false } } });
    await put({ connectors: { zoom: { lookFor: 'Only decisions.' } } });
    expect(Object.keys((await stored()).briefingConnectors).sort()).toEqual(['jira', 'zoom']);
  });

  it('putting the built-in words back on an allowed connector leaves no rule', async () => {
    await put({ connectors: { zoom: { lookFor: 'Only decisions.' } } });
    await put({ connectors: { zoom: { lookFor: null } } });
    expect((await stored()).briefingConnectors).toEqual({});
  });

  it('refuses a connector no briefing reads, words past the limit, and a switch that is not one', async () => {
    expect((await put({ connectors: { onbase: { allowed: false } } })).status).toBe(404);
    expect((await put({ connectors: { jira: { lookFor: 'x'.repeat(2001) } } })).status).toBe(400);
    expect((await put({ enabled: 'no' })).status).toBe(400);
    expect((await stored()).briefingConnectors).toEqual({});
  });

  it('writes nothing, and no audit line, when nothing changed', async () => {
    const response = await put({ enabled: true, connectors: { jira: { allowed: true } } });
    expect(response.status).toBe(200);
    expect(mockAudit).not.toHaveBeenCalled();
  });
});

describe('the model briefings are written with', () => {
  it('refuses one the organization does not have, and saves nothing', async () => {
    const response = await put({ modelId: '00000000-0000-4000-8000-00000000dead' });
    expect(response.status).toBe(404);
    expect((await stored()).briefingModelId).toBe('');
    expect((await put({ modelId: 7 })).status).toBe(400);
  });

  it('is one of the organization’s models, or none for its default', async () => {
    mockModels.mockResolvedValue([{ id: 'm-smart', label: 'Smart', isDefault: false }]);
    const view = await (await put({ modelId: 'm-smart' })).json();
    expect(view.modelId).toBe('m-smart');
    expect((await stored()).briefingModelId).toBe('m-smart');
    expect(mockAudit).toHaveBeenCalledTimes(1);

    // Removed from the roster, it reads as the default, which is what is used.
    mockModels.mockResolvedValue([]);
    expect((await (await GET()).json()).modelId).toBeNull();

    await put({ modelId: null });
    expect((await stored()).briefingModelId).toBe('');
  });
});
