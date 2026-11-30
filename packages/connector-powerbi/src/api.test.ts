import {
  PowerBiRefusal,
  describePowerBiStatus,
  powerbiApiBase,
  powerbiBytes,
  powerbiList,
  powerbiReason,
  powerbiRequest,
} from './api';

const BASE = 'https://api.powerbi.com/v1.0/myorg';

describe('the API root', () => {
  it("is Power BI's own unless a stand-in is named, trailing slashes dropped", () => {
    expect(powerbiApiBase({})).toBe(BASE);
    expect(powerbiApiBase({ POWERBI_API_BASE_URL: 'http://127.0.0.1:4900/powerbi//' })).toBe(
      'http://127.0.0.1:4900/powerbi/v1.0/myorg'
    );
  });
});

describe("Power BI's own words for a refusal", () => {
  it('come from the message, or the detail under pbi.error when the message is empty', () => {
    expect(powerbiReason({ error: { code: 'ItemNotFound', message: 'No such report.' } })).toEqual({
      code: 'ItemNotFound',
      message: 'No such report.',
    });
    expect(
      powerbiReason({
        error: {
          code: 'DatasetExecuteQueriesError',
          'pbi.error': { details: [{ detail: { value: "Cannot find table 'Sale'." } }] },
        },
      })
    ).toEqual({ code: 'DatasetExecuteQueriesError', message: "Cannot find table 'Sale'." });
  });

  it('tell a person what to do about a 401 and a 403', () => {
    expect(describePowerBiStatus(401, { code: '', message: '' })).toContain('reconnect Power BI');
    expect(describePowerBiStatus(403, { code: '', message: 'Setting is off.' })).toMatch(
      /lacks a Power BI permission.*Setting is off\./
    );
  });
});

describe('a call', () => {
  it('reads a listing as its records', async () => {
    const listed = await powerbiList(
      async () => Response.json({ value: [{ id: 'a' }, 'not a record', { id: 'b' }] }),
      BASE,
      '/groups'
    );
    expect(listed).toEqual({ ok: true, values: [{ id: 'a' }, { id: 'b' }] });
  });

  it('reports a refusal with its status, code and words', async () => {
    const answer = await powerbiRequest(
      async () =>
        Response.json({ error: { code: 'PowerBINotAuthorizedException' } }, { status: 403 }),
      BASE,
      'GET',
      '/groups/x/reports'
    );
    expect(answer).toMatchObject({ ok: false, status: 403, code: 'PowerBINotAuthorizedException' });
  });

  it("reports Renkei's own refusal in its words, not as Power BI being unreachable", async () => {
    const answer = await powerbiRequest(
      async () => {
        throw new PowerBiRefusal('Power BI is not connected.');
      },
      BASE,
      'GET',
      '/groups'
    );
    expect(answer).toEqual({ ok: false, code: 'Refused', error: 'Power BI is not connected.' });
  });

  it('refuses bytes past the cap rather than hold them', async () => {
    const answer = await powerbiBytes(
      async () => new Response(new Uint8Array(2048)),
      BASE,
      'GET',
      '/x',
      {
        accept: 'application/zip',
        maxBytes: 1024,
      }
    );
    expect(answer).toMatchObject({ ok: false, code: 'TooLarge' });
  });
});
