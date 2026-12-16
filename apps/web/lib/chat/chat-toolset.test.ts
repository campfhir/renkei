import { switched, toolsetRows } from './chat-toolset';

const options = [
  { key: 'jira', count: 30 },
  { key: 'mirth', count: 12 },
  { key: 'github', count: 40 },
  { key: 'mcp-weather', count: 2, label: 'Weather' },
];

describe('a chat’s toolset, listed and switched one connector at a time', () => {
  it('lists every connector the person can offer, by name, with what is on', () => {
    const rows = toolsetRows(options, { connectors: ['jira'] }, null);
    expect(rows.map((row) => [row.key, row.on])).toEqual([
      ['github', false],
      ['jira', true],
      ['mirth', false],
      ['mcp-weather', false],
    ]);
    expect(rows.find((row) => row.key === 'mcp-weather')?.label).toBe('Weather');
  });

  it('a connector kept to some of its servers reads as on', () => {
    const rows = toolsetRows(options, { connectors: ['mirth', 'mirth:prod'] }, null);
    expect(rows.find((row) => row.key === 'mirth')?.on).toBe(true);
  });

  it('a code space keeps its git hosts on, whatever the chat chose', () => {
    const rows = toolsetRows(options, { connectors: ['jira'] }, 'code');
    expect(rows.find((row) => row.key === 'github')).toMatchObject({ on: true, locked: true });
    expect(switched(rows, { connectors: ['jira'] }, 'github', false)).toEqual({
      ok: false,
      reason: 'locked',
    });
  });

  it('every chat keeps Renkei projects on, whatever it chose', () => {
    const withProjects = [...options, { key: 'projects', count: 14 }];
    const rows = toolsetRows(withProjects, { connectors: [] }, null);
    expect(rows.find((row) => row.key === 'projects')).toMatchObject({ on: true, locked: true });
    expect(switched(rows, { connectors: [] }, 'projects', false)).toEqual({
      ok: false,
      reason: 'locked',
    });
  });

  it('switching one on keeps the rest as they were', () => {
    const effective = { connectors: ['jira'] };
    const rows = toolsetRows(options, effective, null);
    expect(switched(rows, effective, 'github', true)).toEqual({
      ok: true,
      config: { connectors: ['github', 'jira'] },
    });
  });

  it('switching one off takes its choice of servers with it', () => {
    const effective = { connectors: ['jira', 'mirth', 'mirth:prod'] };
    const rows = toolsetRows(options, effective, null);
    expect(switched(rows, effective, 'mirth', false)).toEqual({
      ok: true,
      config: { connectors: ['jira'] },
    });
  });

  it('a connector the person cannot offer is refused', () => {
    const rows = toolsetRows(options, { connectors: [] }, null);
    expect(switched(rows, { connectors: [] }, 'outlook', true)).toEqual({
      ok: false,
      reason: 'unknown',
    });
  });
});
