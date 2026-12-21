import { unconnected } from '@/lib/connectors/could-connect';
import { CONNECT_BRIEF_NAMED, connectBriefOf } from './connect-brief';

const entry = (capabilityKey: string, label: string) => ({
  capabilityKey,
  label,
  summary: `${label} things.`,
});
const OUTLOOK = entry('microsoft', 'Outlook');
const ZOOM = entry('zoom', 'Zoom');

describe('what the chat is told a person could connect', () => {
  it('is what the organization offers them, less what they connected', () => {
    expect(unconnected([OUTLOOK, ZOOM], new Set(['zoom']))).toEqual([OUTLOOK]);
    expect(unconnected([OUTLOOK, ZOOM], new Set(['zoom', 'microsoft']))).toEqual([]);
  });

  it('names each by what the person would call it and what it is for', () => {
    const brief = connectBriefOf([OUTLOOK, ZOOM]);
    expect(brief).toContain('- Outlook: ');
    expect(brief).toContain('- Zoom: ');
    // The way there is the link, not the chat's tools button.
    expect(brief).toContain('call renkei_link with its name');
  });

  it('a connector nobody wrote a sentence for is named by its summary', () => {
    expect(connectBriefOf([entry('mcp-ledger', 'Ledger')])).toContain('- Ledger: Ledger things.');
  });

  it('says nothing when there is nothing left to connect', () => {
    expect(connectBriefOf([])).toBeNull();
  });

  it('names the first dozen and counts the rest', () => {
    const many = Array.from({ length: CONNECT_BRIEF_NAMED + 3 }, (_, index) =>
      entry(`mcp-${index}`, `Server ${index}`)
    );
    const brief = connectBriefOf(many) ?? '';
    expect(brief).toContain(`- Server ${CONNECT_BRIEF_NAMED - 1}: `);
    expect(brief).not.toContain(`- Server ${CONNECT_BRIEF_NAMED}: `);
    expect(brief).toContain('- and 3 more, listed on the Connectors page.');
  });
});
