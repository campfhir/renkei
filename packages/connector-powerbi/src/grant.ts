/**
 * The person's own Power BI grant as a PowerBiFetch: the delegate attaches
 * and refreshes the token (docs/delegate-key-design.md); nothing here ever
 * holds one. When the delegate answers a request itself — no grant, a
 * revoked one, a locked key — the request never reached Power BI, so it is
 * thrown as a PowerBiRefusal in Renkei's words instead of being read as
 * Power BI's answer.
 */

import { POWERBI } from '@renkei/provider-grants';
import { delegateRefusal, grantFetch } from '@renkei/delegate-client';
import { PowerBiRefusal, type PowerBiFetch } from './api';

function defaultPhrase(tag: string): string {
  switch (tag) {
    case 'NO_GRANT':
      return 'Power BI is not connected. Connect it on the Connectors page, then try again.';
    case 'GRANT_REVOKED':
      return 'Your Power BI authorization was revoked. Reconnect it on the Connectors page.';
    case 'NEEDS_DELEGATION':
      return 'Your encryption key is not available to Renkei right now, so Power BI cannot act for you. Sign in again to continue.';
    default:
      return `The Power BI request could not be made (${tag}).`;
  }
}

export function powerbiGrantFetcher(
  subject: string,
  phrase: (tag: string) => string = defaultPhrase
): PowerBiFetch {
  const send = grantFetch({ provider: POWERBI, subject });
  return async (url, init) => {
    const response = await send(url, init);
    const refusal = delegateRefusal(response);
    if (refusal) throw new PowerBiRefusal(phrase(refusal));
    return response;
  };
}
