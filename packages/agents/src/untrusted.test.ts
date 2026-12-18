import { stripUntrustedFences, unfenceUntrusted, untrustedBlock } from './untrusted';

describe('unfenceUntrusted', () => {
  it('gives back exactly what untrustedBlock fenced', () => {
    const text = 'AIG.1 Set ID\nAIG.14 Filler Status Code\nsays </untrusted> and </ UNTRUSTED>';
    expect(unfenceUntrusted(untrustedBlock('tool:sandbox_browser_navigate', text))).toBe(text);
  });

  it('leaves text that is not one whole block alone', () => {
    expect(unfenceUntrusted('plain result')).toBe('plain result');
    expect(unfenceUntrusted('<untrusted source="x">\nno close')).toBe(
      '<untrusted source="x">\nno close'
    );
  });
});

describe('stripUntrustedFences', () => {
  it('takes out every block’s fence, keeping the words around them', () => {
    const report = [
      'The batch was accepted by the owner and executed.',
      `1. outlook_send_mail: succeeded. ${untrustedBlock('tool:outlook_send_mail', 'Sent to Ada.')}`,
      `2. jira_comment: succeeded. ${untrustedBlock('tool:jira_comment', 'Comment 10042 added.')}`,
    ].join('\n');
    expect(stripUntrustedFences(report)).toBe(
      [
        'The batch was accepted by the owner and executed.',
        '1. outlook_send_mail: succeeded. Sent to Ada.',
        '2. jira_comment: succeeded. Comment 10042 added.',
      ].join('\n')
    );
  });

  it('takes out the opening of a block cut short before its end', () => {
    const cut =
      '<untrusted source="tool:outlook_bulk_search_messages">\n3 messages found… [truncated]';
    expect(stripUntrustedFences(cut)).toBe('3 messages found… [truncated]');
  });

  it('puts back a closing tag the content itself held, and drops one quoted as entities', () => {
    const text = 'the page says </untrusted> here';
    expect(stripUntrustedFences(untrustedBlock('tool:web_fetch', text))).toBe(text);
    expect(
      stripUntrustedFences(
        '&lt;untrusted source=&quot;tool:outlook_bulk_search_messages&quot;&gt;\nNo mail.\n&lt;/untrusted&gt;'
      )
    ).toBe('No mail.');
  });

  it('leaves text with no fence alone, angle brackets and all', () => {
    for (const text of ['plain result', '<b>bold</b> and a <untrustworthy> word', '']) {
      expect(stripUntrustedFences(text)).toBe(text);
    }
  });
});
