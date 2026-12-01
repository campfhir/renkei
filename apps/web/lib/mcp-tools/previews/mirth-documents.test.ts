/**
 * A Mirth act that sends an XML document shows the staged file by name with
 * a link that opens it — never the XML, which nobody reads on a card, and
 * never the file's id.
 */

import { PREVIEW_BUILDERS } from './index';
import { nameKey } from './card';

const INSTANCE = '11111111-2222-4333-8444-555555555555';
const FILE = 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const LINK = `https://renkei.example/api/sandbox/files/${FILE}?scope=chat%3Ac1`;

/** What the tool's lookup read of the staged file. */
const staged = (filename: string, name?: string) => ({
  [nameKey('xml file', FILE)]: filename,
  [nameKey('xml length', FILE)]: '48213',
  [nameKey('xml link', FILE)]: LINK,
  ...(name ? { [nameKey('xml name', FILE)]: name } : {}),
});

const build = (tool: string, args: Record<string, unknown>, names: Record<string, string>) => {
  const builder = PREVIEW_BUILDERS[tool];
  if (!builder) throw new Error(`no builder for ${tool}`);
  return builder(args, names);
};

describe('a card for an act that sends a staged document', () => {
  it('names the channel and its file, and links to the document', () => {
    const card = build(
      'mirth_import_channel',
      { instanceId: INSTANCE, channelFileId: FILE },
      staged('ADT In.xml', 'ADT In')
    );
    expect(card.title).toBe('Import the channel ADT In');
    expect(card.body).toMatchObject({
      kind: 'document',
      title: 'ADT In.xml (48,213 characters)',
      link: { href: LINK, label: 'Open ADT In.xml' },
    });
    expect(card.body).not.toHaveProperty('body');
  });

  it('gives a row of a change card the same file and link', () => {
    const card = build(
      'mirth_update_alert',
      { instanceId: INSTANCE, alertId: 'Queue alert', alertModelFileId: FILE },
      staged('Queue alert.xml')
    );
    expect(card.body).toMatchObject({
      kind: 'change',
      rows: [
        {
          label: 'New definition',
          value: 'Queue alert.xml (48,213 characters)',
          link: { href: LINK, label: 'Open Queue alert.xml' },
        },
      ],
    });
  });

  it('never draws the XML or shows the file id', () => {
    for (const [tool, args] of [
      ['mirth_import_channel', { instanceId: INSTANCE, channelFileId: FILE }],
      ['mirth_update_user', { instanceId: INSTANCE, userId: 7, userFileId: FILE }],
      ['mirth_update_server_settings', { instanceId: INSTANCE, settingsFileId: FILE }],
    ] as const) {
      const card = build(tool, args, staged('document.xml'));
      const drawn = JSON.stringify({ ...card, body: { ...card.body, link: undefined } });
      expect(drawn).not.toContain('<');
      expect(drawn.replace(LINK, '')).not.toContain(FILE);
    }
  });

  it('says the file could not be read, with no link, when the lookup found nothing', () => {
    const card = build('mirth_import_channel', { instanceId: INSTANCE, channelFileId: FILE }, {});
    expect(card.title).toBe('Import the channel from XML');
    expect(card.body).toMatchObject({ title: 'A staged file; it could not be read here.' });
    expect(card.body).not.toHaveProperty('link');
  });
});
