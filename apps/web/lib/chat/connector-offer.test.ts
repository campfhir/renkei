import {
  MAX_OFFERED_CONNECTORS,
  continueText,
  parseOfferRequest,
  refusedText,
  unavailableText,
  type ConnectorOffer,
} from './connector-offer';

const offer = (key: string, label: string, state: ConnectorOffer['state']): ConnectorOffer => ({
  key,
  label,
  benefit: `What ${label} is for.`,
  state,
  signIn: null,
  row: key,
});

describe('what the model may offer', () => {
  it('takes connector keys, once each', () => {
    expect(parseOfferRequest({ connectors: ['jira', ' microsoft ', 'jira'] })).toEqual({
      ok: true,
      request: { connectors: ['jira', 'microsoft'] },
    });
  });

  it('refuses a call with no key in it', () => {
    expect(parseOfferRequest({}).ok).toBe(false);
    expect(parseOfferRequest({ connectors: ['Not A Key', 7] }).ok).toBe(false);
  });

  it('refuses more than a card holds', () => {
    const many = Array.from({ length: MAX_OFFERED_CONNECTORS + 1 }, (_, index) => `mcp-s${index}`);
    expect(parseOfferRequest({ connectors: many }).ok).toBe(false);
  });
});

describe('what the model is told is unavailable', () => {
  it('lists what is switched off apart from what is not connected, by key', () => {
    const text = unavailableText([
      offer('jira', 'Jira', 'off'),
      offer('microsoft', 'Outlook', 'connect'),
      offer('github', 'GitHub', 'on'),
    ]);
    expect(text).toContain('switched off in this chat');
    expect(text).toContain('- jira (Jira): What Jira is for.');
    expect(text).toContain('Not connected');
    expect(text).toContain('- microsoft (Outlook): What Outlook is for.');
    expect(text).not.toContain('github');
    expect(text).toContain('chat_offer_connectors');
  });

  it('says so when nothing is', () => {
    expect(unavailableText([offer('github', 'GitHub', 'on')])).toMatch(/^Nothing is unavailable/);
  });

  it('says why a key was not offered', () => {
    const text = refusedText(['github', 'nope'], [offer('github', 'GitHub', 'on')]);
    expect(text).toContain('Already on in this chat: github');
    expect(text).toContain('Not something this person can connect: nope');
  });
});

describe('what Continue says', () => {
  it('names what is on now', () => {
    expect(continueText(['Jira'])).toBe('Jira is on in this chat now. Please continue.');
    expect(continueText(['Jira', 'Outlook', 'Zoom'])).toBe(
      'Jira, Outlook and Zoom are on in this chat now. Please continue.'
    );
  });
});
