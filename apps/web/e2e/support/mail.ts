/**
 * The mail the app sends itself, in a spec: the organization's message
 * service set up as Organization › Mail sets it up, pointed at the
 * stand-in (sandbox-stub.mjs), and what the stand-in was sent.
 */

import { expect, type APIRequestContext } from '@playwright/test';
import { SANDBOX_STUB_URL } from '../constants';

/** The setup every spec writes: shared by the whole organization, so written the same by all. */
export const E2E_MAIL = { url: `${SANDBOX_STUB_URL}/messages`, clientId: 'client_e2e' };

/**
 * Set the organization's mail up, as the signed-in administrator:
 * switched on and left on.
 */
export async function mailThroughStub(request: APIRequestContext): Promise<void> {
  const saved = await request.put('/api/admin/message-service', {
    data: { ...E2E_MAIL, from: '' },
  });
  expect(saved.ok(), `PUT /api/admin/message-service: ${await saved.text()}`).toBe(true);
}

export interface SentMail {
  to: string;
  subject: string;
  data: Record<string, string>;
  /** What the app signed for the token that carried this mail. */
  assertion: string;
}

/** The last mail the stand-in accepted for an address. */
export async function mailSentTo(email: string): Promise<SentMail> {
  const response = await fetch(`${SANDBOX_STUB_URL}/messages/sent?to=${encodeURIComponent(email)}`);
  expect(response.ok, `no mail was sent to ${email}`).toBe(true);
  return response.json();
}
