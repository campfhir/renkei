/** The pipeline-secrets card: what it asks for, what Save sends, and that no value reaches the chat. */

import {
  destination,
  dismissOutcome,
  planSave,
  readRequest,
  saveOutcome,
  type SecretsRequest,
} from './secrets-request.model';

const content = {
  previewId: 'p1',
  projectId: 'proj-1',
  repository: 'acme/site',
  host: 'github',
  environment: 'production',
  secrets: [
    { key: 'DEPLOY_TOKEN', why: 'The deploy step logs in with it.', exists: false },
    { key: 'SENTRY_DSN', why: '', exists: true },
  ],
};

function request(extra: Record<string, unknown> = {}): SecretsRequest {
  const read = readRequest({ ...content, ...extra }, false, '');
  if (!read.ok) throw new Error(read.error);
  return read.request;
}

describe('readRequest', () => {
  it('reads the secrets asked for, where they go, and the key its decision is kept under', () => {
    expect(request()).toMatchObject({
      hostLabel: 'GitHub',
      environment: 'production',
      stateKey: 'renkei-preview:p1',
      secrets: [
        { key: 'DEPLOY_TOKEN', exists: false },
        { key: 'SENTRY_DSN', exists: true },
      ],
    });
  });

  it('shows the error when the request failed or names nothing', () => {
    expect(readRequest(content, true, 'No access.')).toEqual({ ok: false, error: 'No access.' });
    expect(readRequest({ ...content, secrets: [] }, false, '')).toMatchObject({ ok: false });
  });
});

describe('destination', () => {
  it("names the environment, or the repository's own set", () => {
    expect(destination(request())).toBe('the production environment of acme/site');
    expect(destination(request({ environment: '' }))).toBe('the repository acme/site');
  });
});

describe('planSave', () => {
  it('sends the typed values by name, leaving out the empty ones', () => {
    expect(planSave(request(), { DEPLOY_TOKEN: 's3cret', SENTRY_DSN: '' })).toEqual({
      ok: true,
      args: {
        previewId: 'p1',
        projectId: 'proj-1',
        environment: 'production',
        secrets: { DEPLOY_TOKEN: 's3cret' },
      },
      names: ['DEPLOY_TOKEN'],
      skipped: ['SENTRY_DSN'],
    });
  });

  it('sends no environment for the repository set', () => {
    const plan = planSave(request({ environment: null }), { DEPLOY_TOKEN: 'x' });
    expect(plan.ok && plan.args).not.toHaveProperty('environment');
  });

  it('refuses nothing typed, and a value of only spaces', () => {
    expect(planSave(request(), {})).toEqual({ ok: false, error: 'Enter at least one value.' });
    expect(planSave(request(), { DEPLOY_TOKEN: '   ' })).toEqual({
      ok: false,
      error: 'DEPLOY_TOKEN is only spaces.',
    });
  });
});

describe('saveOutcome', () => {
  const plan = planSave(request(), { DEPLOY_TOKEN: 'hunter2-value' });
  if (!plan.ok) throw new Error('plan');

  it('leaves a receipt and a note to the chat that name the secrets and hold no value', () => {
    const outcome = saveOutcome(request(), plan, {
      isError: false,
      text: 'Saved as secrets: DEPLOY_TOKEN.',
    });
    expect(outcome).toMatchObject({
      ok: true,
      done: { icon: 'sent', headline: 'Saved 1 secret to GitHub' },
    });
    const text = JSON.stringify(outcome);
    expect(text).toContain('DEPLOY_TOKEN');
    expect(text).toContain('SENTRY_DSN');
    expect(text).not.toContain('hunter2-value');
  });

  it('keeps the card open with the host’s reason when the save is refused', () => {
    expect(saveOutcome(request(), plan, { isError: true, text: 'Missing scope.' })).toEqual({
      ok: false,
      error: 'Missing scope.',
    });
  });
});

describe('dismissOutcome', () => {
  it('tells the chat nothing was saved', () => {
    expect(dismissOutcome(request()).context).toContain('nothing was saved');
  });
});
