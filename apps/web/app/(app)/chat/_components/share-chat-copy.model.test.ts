import {
  canSendCopy,
  exportHref,
  initialShareCopy,
  shareCopyReducer,
  shareKind,
  type ShareCopyAction,
} from './share-chat-copy.model';

const fold = (...actions: ShareCopyAction[]) => actions.reduce(shareCopyReducer, initialShareCopy);

describe('Send a copy, in a chat’s Share dialog', () => {
  it('waits for the file before the button can be pressed', () => {
    expect(canSendCopy(initialShareCopy)).toBe(false);
    expect(canSendCopy(fold({ type: 'loaded', toolCalls: false, text: '# Chat\n' }))).toBe(true);
  });

  it('waits again when tool calls are switched on, for the file that holds them', () => {
    const state = fold(
      { type: 'loaded', toolCalls: false, text: '# Chat\n' },
      { type: 'toolCallsSet', on: true }
    );
    expect(state).toEqual({ toolCalls: true, text: null, copied: false, error: null });
  });

  it('ignores a file that arrives for the setting the person has left', () => {
    const state = fold(
      { type: 'toolCallsSet', on: true },
      { type: 'loaded', toolCalls: false, text: 'without calls' }
    );
    expect(canSendCopy(state)).toBe(false);
    expect(shareCopyReducer(state, { type: 'loaded', toolCalls: true, text: 'with' }).text).toBe(
      'with'
    );
  });

  it('says so when the chat cannot be read, and keeps the button off', () => {
    const state = fold({ type: 'loadFailed', toolCalls: false });
    expect(state.error).toBe('The chat could not be read.');
    expect(canSendCopy(state)).toBe(false);
  });

  it('keeps the file when the share sheet fails, and says so', () => {
    const state = fold({ type: 'loaded', toolCalls: false, text: 'x' }, { type: 'shareFailed' });
    expect(state).toMatchObject({ text: 'x', error: 'The chat could not be shared.' });
  });

  it('says Copied after a copy, until the switch changes what would be copied', () => {
    const copied = fold({ type: 'loaded', toolCalls: false, text: 'x' }, { type: 'copied' });
    expect(copied.copied).toBe(true);
    expect(shareCopyReducer(copied, { type: 'toolCallsSet', on: true }).copied).toBe(false);
  });

  it('says so when the clipboard refuses', () => {
    expect(fold({ type: 'copyFailed' })).toMatchObject({
      copied: false,
      error: 'The chat could not be copied.',
    });
  });

  it('downloads the chat without its tool calls, and with them once switched on', () => {
    expect(exportHref('c1', false)).toBe('/api/chat/chats/c1/export');
    expect(exportHref('c1', true)).toBe('/api/chat/chats/c1/export?tools=1');
  });

  it('hands over the file where the device shares such files, else the text', () => {
    expect(shareKind(true)).toBe('file');
    expect(shareKind(false)).toBe('text');
  });
});
