/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * Where the person's OneDrive stands for a send tool's call
 * (onedrive-state.ts): by the chat's own switch when the call came from a
 * chat, else by what their Microsoft grant may do.
 */

import type { MCPToolContext } from '../common';

const connectorOffers = jest.fn();
jest.mock('@/lib/chat/connector-offer-state', () => ({
  connectorOffers: (...args: unknown[]) => connectorOffers(...args),
}));
const getChatRow = jest.fn();
jest.mock('@/lib/chat/store', () => ({ getChatRow: (id: string) => getChatRow(id) }));

import { oneDriveStateFor } from './onedrive-state';

const inChat = (graphScopes?: string[]) =>
  ({ subject: 'subject-1', sandboxScope: 'chat:chat-1', graphScopes }) as MCPToolContext;

beforeEach(() => {
  jest.clearAllMocks();
  getChatRow.mockResolvedValue({ id: 'chat-1' });
});

const offered = (state: string) =>
  connectorOffers.mockResolvedValue([
    { key: 'onedrive', state },
    { key: 'jira', state: 'on' },
  ]);

describe('oneDriveStateFor', () => {
  it('follows the chat’s switch', async () => {
    offered('on');
    expect(await oneDriveStateFor(inChat(['Files.ReadWrite']))).toBe('on');
    offered('off');
    expect(await oneDriveStateFor(inChat(['Files.ReadWrite']))).toBe('off');
    expect(getChatRow).toHaveBeenCalledWith('chat-1');
  });

  it('is none when OneDrive is not connected, or not among what the chat could have', async () => {
    offered('connect');
    expect(await oneDriveStateFor(inChat())).toBe('none');
    connectorOffers.mockResolvedValue([]);
    expect(await oneDriveStateFor(inChat())).toBe('none');
  });

  it('is none on a grant that may only read files, without asking the chat', async () => {
    expect(await oneDriveStateFor(inChat(['Mail.Send', 'Files.Read']))).toBe('none');
    expect(connectorOffers).not.toHaveBeenCalled();
  });

  it('goes by the grant outside a chat: a bot’s run, another client, a code space', async () => {
    const bot = { subject: 'subject-1', graphScopes: ['Files.ReadWrite.All'] } as MCPToolContext;
    expect(await oneDriveStateFor(bot)).toBe('on');
    const codeSpace = { subject: 'subject-1', sandboxScope: 'space:space-1' } as MCPToolContext;
    expect(await oneDriveStateFor(codeSpace)).toBe('on');
    expect(getChatRow).not.toHaveBeenCalled();
  });
});
