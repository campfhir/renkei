import {
  chatReturn,
  connectedPath,
  offeredReturn,
  connectedWords,
  returnCookie,
  returnPath,
  withBack,
  withoutConnected,
} from './connect-return';

describe('where a person goes back to after connecting', () => {
  it('is the page that sent them, when it is one of the app’s', () => {
    expect(returnPath('/')).toBe('/');
    expect(returnPath('/chat/abc?x=1')).toBe('/chat/abc?x=1');
  });

  it('is Connectors for anything that is not', () => {
    for (const value of [
      null,
      '',
      'https://evil.example/',
      '//evil.example/',
      '/\\evil.example',
      'javascript:alert(1)',
      '/api/test/session',
      `/${'a'.repeat(600)}`,
    ]) {
      expect(returnPath(value)).toBe('/preferences/connectors');
    }
  });

  it('says what was connected on the way back', () => {
    expect(connectedPath('/', 'microsoft')).toBe('/?connected=microsoft');
    expect(connectedPath('/chat/abc?x=1', 'jira')).toBe('/chat/abc?x=1&connected=jira');
    expect(connectedPath(undefined, 'zoom')).toBe('/preferences/connectors?connected=zoom');
    expect(connectedPath('https://evil.example/', 'zoom')).toBe(
      '/preferences/connectors?connected=zoom'
    );
  });

  it('and the note comes off the address once it has been said', () => {
    expect(withoutConnected('/?connected=microsoft')).toBe('/');
    expect(withoutConnected('/chat/abc?x=1&connected=jira#end')).toBe('/chat/abc?x=1#end');
  });
});

describe('a link to Connectors that comes back', () => {
  it('names the page it is on, and keeps the connector it points at', () => {
    expect(withBack('/preferences/connectors', '/')).toBe('/preferences/connectors?back=%2F');
    expect(withBack('/preferences/connectors?find=zoom#connector-zoom', '/chat/abc')).toBe(
      '/preferences/connectors?find=zoom&back=%2Fchat%2Fabc#connector-zoom'
    );
  });

  it('is kept for ten minutes, as a path of the app only', () => {
    expect(returnCookie('/chat/abc')).toBe(
      'renkei_connect_return=%2Fchat%2Fabc; Path=/; Max-Age=600; SameSite=Lax'
    );
    expect(returnCookie('//evil.example')).toContain('=%2Fpreferences%2Fconnectors;');
  });
});

describe('a connect that a chat’s card started', () => {
  const chat = '0b0f6a52-7c7e-4e0c-9f0e-2f1d5a3b9c11';

  it('comes back to the chat, which is told what the card offered', () => {
    const back = chatReturn(chat, ['jira', 'microsoft']);
    expect(returnPath(back)).toBe(back);
    expect(offeredReturn(back)).toEqual({
      back: `/chat/${chat}`,
      chatId: chat,
      offered: ['jira', 'microsoft'],
    });
    expect(connectedPath(offeredReturn(back).back, 'jira')).toBe(`/chat/${chat}?connected=jira`);
  });

  it('switches nothing on for a return to any other page', () => {
    expect(offeredReturn('/?offered=jira')).toEqual({ back: '/', chatId: null, offered: [] });
    expect(offeredReturn(undefined)).toEqual({
      back: '/preferences/connectors',
      chatId: null,
      offered: [],
    });
    expect(offeredReturn(`/chat/${chat}`).offered).toEqual([]);
  });
});

describe('what the person is told', () => {
  it('names what was connected, or says so plainly when it has no name here', () => {
    expect(connectedWords('Outlook')).toBe('Outlook is connected.');
    expect(connectedWords(null)).toBe('It is connected.');
  });
});
