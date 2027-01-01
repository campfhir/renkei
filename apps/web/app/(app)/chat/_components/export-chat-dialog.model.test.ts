import {
  exportChatReducer,
  exportHref,
  initialExportChat,
  type ExportChatAction,
} from './export-chat-dialog.model';

const fold = (...actions: ExportChatAction[]) =>
  actions.reduce(exportChatReducer, initialExportChat);

describe('the Export dialog', () => {
  it('opens without tool calls, and downloads the chat without them', () => {
    expect(initialExportChat.toolCalls).toBe(false);
    expect(exportHref('c1', initialExportChat)).toBe('/api/chat/chats/c1/export');
  });

  it('downloads with tool calls once they are switched on', () => {
    expect(exportHref('c1', fold({ type: 'toolCallsSet', on: true }))).toBe(
      '/api/chat/chats/c1/export?tools=1'
    );
  });

  it('says Copied after a copy, until the switch changes what would be copied', () => {
    expect(fold({ type: 'copied' }).copied).toBe(true);
    expect(fold({ type: 'copied' }, { type: 'toolCallsSet', on: true }).copied).toBe(false);
  });

  it('says so when the clipboard refuses, and a copy that works takes that away', () => {
    const failed = fold({ type: 'copyFailed' });
    expect(failed).toMatchObject({ copied: false, error: 'The chat could not be copied.' });
    expect(exportChatReducer(failed, { type: 'copied' })).toMatchObject({
      copied: true,
      error: null,
    });
  });
});
