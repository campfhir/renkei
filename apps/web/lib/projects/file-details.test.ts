import {
  cleanTitle,
  columnValue,
  columnsPath,
  detailsPrompt,
  detailsStatus,
  detailsToolDef,
  fieldsBody,
  fieldsPath,
  isBeingDescribed,
  parseDetails,
  readDetailsEdit,
  tagsOf,
  writableColumns,
  type LibraryColumn,
} from './file-details';

const GRAPH_COLUMNS = [
  { name: 'Title', displayName: 'Title', text: {} },
  { name: 'DocType', displayName: 'Document type', choice: { choices: ['Brief', 'Contract'] } },
  {
    name: 'Topics',
    displayName: 'Topics',
    choice: { displayAs: 'checkBoxes', choices: ['Legal', 'Finance', 'People'] },
  },
  {
    name: 'Summary',
    displayName: 'Summary',
    description: ' What it says. ',
    text: { allowMultipleLines: true },
  },
  { name: 'Client', displayName: 'Client', text: {} },
  { name: 'Pages', displayName: 'Pages', number: {} },
  { name: 'Signed', displayName: 'Signed', boolean: {} },
  { name: 'ReviewDate', displayName: 'Review by', dateTime: {} },
  { name: 'Owner', displayName: 'Owner', personOrGroup: {} },
  { name: 'Department', displayName: 'Department', lookup: {} },
  { name: 'Category', displayName: 'Category', term: {} },
  { name: 'Modified', displayName: 'Modified', readOnly: true, dateTime: {} },
  { name: 'Hidden', displayName: 'Hidden', hidden: true, text: {} },
  { name: '_ExtendedDescription', displayName: 'Description', text: {} },
  { name: 'Empty', displayName: 'Empty', choice: { choices: [] } },
  'junk',
];

const columns = writableColumns(GRAPH_COLUMNS);
const column = (name: string): LibraryColumn => {
  const found = columns.find((offered) => offered.name === name);
  if (!found) throw new Error(`no column ${name}`);
  return found;
};

describe('a library’s columns', () => {
  it('are offered when a person could type into them and the value can be checked', () => {
    expect(columns.map((offered) => [offered.name, offered.kind])).toEqual([
      ['DocType', 'choice'],
      ['Topics', 'choices'],
      ['Summary', 'note'],
      ['Client', 'text'],
      ['Pages', 'number'],
      ['Signed', 'boolean'],
      ['ReviewDate', 'date'],
    ]);
    expect(column('Summary')).toMatchObject({ label: 'Summary', hint: 'What it says.' });
    expect(column('DocType').choices).toEqual(['Brief', 'Contract']);
  });

  it('are read and written at the library the file is in', () => {
    expect(columnsPath('b!drive')).toBe('/drives/b!drive/list/columns?$top=200');
    expect(fieldsPath('b!drive', 'item 1')).toBe('/drives/b!drive/items/item%201/listItem/fields');
  });
});

describe('what the model says for a column', () => {
  it('is kept as the value the column holds', () => {
    expect(columnValue(column('Client'), '  Acme \n Ltd ')).toBe('Acme Ltd');
    expect(columnValue(column('Summary'), 'Two lines.\nOf text.')).toBe('Two lines.\nOf text.');
    expect(columnValue(column('DocType'), 'contract')).toBe('Contract');
    expect(columnValue(column('Topics'), 'legal, People; legal')).toEqual(['Legal', 'People']);
    expect(columnValue(column('Pages'), '1,204')).toBe(1204);
    expect(columnValue(column('Signed'), 'Yes')).toBe(true);
    expect(columnValue(column('Signed'), 'false')).toBe(false);
    expect(columnValue(column('ReviewDate'), '2027-03-12')).toBe('2027-03-12T00:00:00Z');
  });

  it('is dropped when the column cannot hold it', () => {
    expect(columnValue(column('DocType'), 'Memo')).toBeUndefined();
    expect(columnValue(column('Topics'), 'Sport')).toBeUndefined();
    expect(columnValue(column('Pages'), 'about ten')).toBeUndefined();
    expect(columnValue(column('Signed'), 'maybe')).toBeUndefined();
    expect(columnValue(column('ReviewDate'), '12 March 2027')).toBeUndefined();
    expect(columnValue(column('ReviewDate'), '2027-02-30')).toBeUndefined();
    expect(columnValue(column('Client'), '   ')).toBeUndefined();
  });
});

describe('the model’s answer about a file', () => {
  const answer = {
    title: '  Master services  agreement ',
    summary: 'The agreement between Acme and Contoso.',
    keywords: ['Acme', 'contract', 'acme'],
    columns: [
      { name: 'DocType', value: 'Contract' },
      { name: 'Topics', value: 'Legal, Finance' },
      { name: 'Pages', value: 'many' },
      { name: 'Owner', value: 'Ada Lovelace' },
      { name: 'Title', value: 'Overwritten' },
      'junk',
    ],
  };

  it('becomes what is kept and the fields the library takes', () => {
    expect(parseDetails(answer, columns)).toEqual({
      details: {
        title: 'Master services agreement',
        description: 'The agreement between Acme and Contoso.',
        tags: ['Acme', 'contract'],
      },
      fields: {
        Title: 'Master services agreement',
        DocType: 'Contract',
        'Topics@odata.type': 'Collection(Edm.String)',
        Topics: ['Legal', 'Finance'],
      },
    });
  });

  it('is nothing without a summary, and leaves Title alone without a title', () => {
    expect(parseDetails({ title: 'A title', keywords: [] }, columns)).toBeNull();
    expect(parseDetails(null, columns)).toBeNull();
    expect(parseDetails({ summary: 'About something.', keywords: [] }, columns)).toEqual({
      details: { title: null, description: 'About something.', tags: [] },
      fields: {},
    });
    expect(fieldsBody(null)).toEqual({});
    expect(cleanTitle('x'.repeat(300))).toHaveLength(255);
  });

  it('is asked for with the library’s columns by name', () => {
    const tool = detailsToolDef(columns);
    expect(tool.inputSchema.properties.columns.items.properties.name.enum).toEqual(
      columns.map((offered) => offered.name)
    );
    const prompt = detailsPrompt(
      { filename: 'msa.pdf', contentType: 'application/pdf' },
      'x'.repeat(50_000),
      columns
    );
    expect(prompt).toContain('- DocType (“Document type”): one of Brief | Contract');
    expect(prompt).toContain('- Summary (“Summary”): a few sentences. What it says.');
    expect(prompt).toContain('<file name="msa.pdf" type="application/pdf" truncated="true">');
    expect(detailsPrompt({ filename: 'a.txt', contentType: 'text/plain' }, 'Hi', [])).toContain(
      'The library has no columns of its own to fill.'
    );
  });
});

describe('a person’s edit of what a file is about', () => {
  it('keeps a title, a description and distinct tags, each bounded', () => {
    expect(
      readDetailsEdit({
        title: ' The  brief ',
        description: ' What we\n are doing. ',
        tags: ['Portal', ' portal ', 'brief', 7, ''],
      })
    ).toEqual({
      ok: true,
      value: { title: 'The brief', description: 'What we are doing.', tags: ['Portal', 'brief'] },
    });
  });

  it('may empty any of them, and refuses what is not a list of tags', () => {
    expect(readDetailsEdit({})).toEqual({
      ok: true,
      value: { title: null, description: null, tags: [] },
    });
    expect(readDetailsEdit({ tags: 'portal' }).ok).toBe(false);
    expect(readDetailsEdit(null).ok).toBe(false);
  });

  it('reads tags typed in one box', () => {
    expect(tagsOf(' portal,  client  onboarding ,, brief')).toEqual([
      'portal',
      'client onboarding',
      'brief',
    ]);
  });

  it('counts a file as being described only for a short while after it is added or taken up', () => {
    const added = new Date('2026-12-14T10:00:00Z');
    const at = (seconds: number) => added.getTime() + seconds * 1000;
    const file = (detailsStatus: string, detailsAt: Date | null = null) => ({
      detailsStatus,
      createdAt: added,
      detailsAt,
    });
    expect(isBeingDescribed(file('pending'), at(5))).toBe(true);
    expect(isBeingDescribed(file('pending'), at(300))).toBe(false);
    expect(isBeingDescribed(file('running', new Date(at(280))), at(300))).toBe(true);
    expect(isBeingDescribed(file('done', new Date(at(3))), at(5))).toBe(false);
    expect(isBeingDescribed(file('none'), at(5))).toBe(false);
  });

  it('reads a stored status it does not know as failed', () => {
    expect(detailsStatus('running')).toBe('running');
    expect(detailsStatus('weird')).toBe('failed');
  });
});
