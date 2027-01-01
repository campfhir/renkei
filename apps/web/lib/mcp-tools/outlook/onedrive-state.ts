/**
 * Where the person's OneDrive stands for one call of a send tool
 * (file-refs.ts's OneDriveState): theirs to share from, connected and
 * switched off in the chat the call came from, or not there to write to.
 *
 * The send tools run on the person's Microsoft grant whatever the chat
 * has switched on, so the grant alone would say "on" for a chat whose
 * OneDrive the person turned off. A chat turn's token names its chat
 * (`sandboxScope`), and the chat's own toolset says whether OneDrive is
 * on there. A call from anywhere else (a bot's run, another client, a
 * code space's chat) has no such switch and goes by the grant.
 */

import { connectorOffers } from '@/lib/chat/connector-offer-state';
import { getChatRow } from '@/lib/chat/store';
import type { MCPToolContext } from '../common';
import type { OneDriveState } from './file-refs';

/** Adding a file to a drive and sharing it both need the grant to write there. */
const WRITE_SCOPES = ['Files.ReadWrite', 'Files.ReadWrite.All'];

const chatIdOf = (scope: string | undefined): string | null =>
  scope?.startsWith('chat:') ? scope.slice('chat:'.length) : null;

export async function oneDriveStateFor(context: MCPToolContext): Promise<OneDriveState> {
  const mayWrite =
    context.graphScopes === undefined ||
    context.graphScopes.some((scope) => WRITE_SCOPES.includes(scope));
  if (!mayWrite) return 'none';
  const chatId = chatIdOf(context.sandboxScope);
  const chat = chatId && context.subject ? await getChatRow(chatId) : null;
  if (!chat || !context.subject) return 'on';
  const offers = await connectorOffers(context.subject, chat);
  const state = offers.find((offer) => offer.key === 'onedrive')?.state;
  return state === 'on' ? 'on' : state === 'off' ? 'off' : 'none';
}
