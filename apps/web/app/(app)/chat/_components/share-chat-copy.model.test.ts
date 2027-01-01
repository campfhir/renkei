import {
  downloadWay,
  exportHref,
  initialShareCopy,
  shareCopyReducer,
  textToSend,
  type ShareCopyAction,
} from './share-chat-copy.model';

const fold = (...actions: ShareCopyAction[]) => actions.reduce(shareCopyReducer, initialShareCopy);

describe('Copy chat and Download chat, in a chat’s Share dialog', () => {
  it('has nothing to copy or share until the chat has been fetched', () => {
    expect(textToSend(initialShareCopy, false)).toBeNull();
    expect(textToSend(initialShareCopy, true)).toBeNull();
  });

  it('sends the chat without tool calls from the button, with them from its menu', () => {
    const state = fold(
      { type: 'loaded', toolCalls: false, text: 'prose' },
      { type: 'loaded', toolCalls: true, text: 'prose and calls' }
    );
    expect(textToSend(state, false)).toBe('prose');
    expect(textToSend(state, true)).toBe('prose and calls');
  });

  it('can send one form while the other is still on its way', () => {
    const state = fold({ type: 'loaded', toolCalls: false, text: 'prose' });
    expect(textToSend(state, false)).toBe('prose');
    expect(textToSend(state, true)).toBeNull();
  });

  it('opens one chevron menu at a time, and a second press shuts it', () => {
    expect(fold({ type: 'menuToggled', way: 'copy' }).menu).toBe('copy');
    expect(
      fold({ type: 'menuToggled', way: 'copy' }, { type: 'menuToggled', way: 'download' }).menu
    ).toBe('download');
    expect(
      fold({ type: 'menuToggled', way: 'copy' }, { type: 'menuToggled', way: 'copy' }).menu
    ).toBeNull();
    expect(fold({ type: 'menuToggled', way: 'download' }, { type: 'menuClosed' }).menu).toBeNull();
  });

  it('says Copied after a copy', () => {
    expect(fold({ type: 'copied' }).copied).toBe(true);
  });

  it('says so when the clipboard refuses, and a copy that works takes that away', () => {
    const failed = fold({ type: 'copyFailed' });
    expect(failed).toMatchObject({ copied: false, error: 'The chat could not be copied.' });
    expect(shareCopyReducer(failed, { type: 'copied' })).toMatchObject({
      copied: true,
      error: null,
    });
  });

  it('says so when the chat cannot be read, or the share sheet fails', () => {
    expect(fold({ type: 'loadFailed' }).error).toBe('The chat could not be read.');
    expect(fold({ type: 'shareFailed' }).error).toBe('The chat could not be shared.');
  });

  it('downloads the chat without its tool calls, or with them', () => {
    expect(exportHref('c1', false)).toBe('/api/chat/chats/c1/export');
    expect(exportHref('c1', true)).toBe('/api/chat/chats/c1/export?tools=1');
  });

  it('downloads through the share sheet on a phone whose sheet takes the file', () => {
    expect(downloadWay({ hasShareSheet: true, touch: true, sharesFile: true })).toBe('sheet');
  });

  it('downloads as a browser download on a desktop, share sheet or not', () => {
    expect(downloadWay({ hasShareSheet: true, touch: false, sharesFile: true })).toBe('link');
    expect(downloadWay({ hasShareSheet: false, touch: false, sharesFile: false })).toBe('link');
  });

  it('falls back to a browser download on a phone whose sheet will not take the file', () => {
    expect(downloadWay({ hasShareSheet: true, touch: true, sharesFile: false })).toBe('link');
    expect(downloadWay({ hasShareSheet: false, touch: true, sharesFile: false })).toBe('link');
  });
});
