import { platformStanding, withGiven, withoutGiven } from './platform-tools';

const tool = (name: string, kind: 'read' | 'act', extra: { appOnly?: boolean } = {}) => ({
  name,
  kind,
  appOnly: extra.appOnly ?? false,
  previewOf: null,
});

describe('where one of Renkei’s own tools stands for a bot', () => {
  it('gives every bot cards, its owner’s memory and its scratch files', () => {
    expect(platformStanding('card_create')).toBe('given');
    expect(platformStanding('user_memory_list')).toBe('given');
    expect(platformStanding('sandbox_read_file')).toBe('given');
    expect(platformStanding('sandbox_run_python')).toBe('given');
  });

  it('puts what reaches the web under the browser switch', () => {
    expect(platformStanding('sandbox_browser_navigate')).toBe('browser');
    expect(platformStanding('sandbox_crawl_plan')).toBe('browser');
    expect(platformStanding('sandbox_fetch_page')).toBe('browser');
    expect(platformStanding('sandbox_download_url')).toBe('browser');
  });

  it('offers no bot the tools that edit bots, read the log, run bulk jobs or show deployments', () => {
    expect(platformStanding('agent_create')).toBe('never');
    expect(platformStanding('log_search')).toBe('never');
    expect(platformStanding('batch_start_document_pipeline')).toBe('never');
    expect(platformStanding('deployments_status')).toBe('never');
  });

  it('leaves a connector’s tool, and one of no known connector, to be chosen', () => {
    expect(platformStanding('jira_search')).toBe('chosen');
    expect(platformStanding('something_unheard_of')).toBe('chosen');
  });
});

describe('putting the given tools on a bot', () => {
  const catalog = [
    tool('jira_search', 'read'),
    tool('card_list', 'read'),
    tool('card_create', 'act'),
    tool('card_dismiss', 'act', { appOnly: true }),
    tool('sandbox_read_file', 'read'),
    tool('sandbox_browser_navigate', 'act'),
    tool('log_search', 'read'),
  ];

  it('adds every given tool its owner has, after what was chosen, and lets the ones that change something run without asking', () => {
    expect(withGiven({ tools: ['jira_search'], allowedActions: [] }, catalog)).toEqual({
      tools: ['jira_search', 'card_list', 'card_create', 'sandbox_read_file'],
      allowedActions: ['card_create'],
    });
  });

  it('adds none twice, and none a card’s button alone can call', () => {
    const once = withGiven({ tools: ['jira_search'], allowedActions: [] }, catalog);
    expect(withGiven(once, catalog)).toEqual(once);
    expect(once.tools).not.toContain('card_dismiss');
  });

  it('leaves a given tool its author sent by name as they sent it: one that asked keeps asking', () => {
    expect(withGiven({ tools: ['card_create'], allowedActions: [] }, catalog)).toEqual({
      tools: ['card_create', 'card_list', 'sandbox_read_file'],
      allowedActions: [],
    });
  });

  it('leaves the browser and what no bot is offered as they were sent', () => {
    const saved = withGiven(
      { tools: ['sandbox_browser_navigate'], allowedActions: ['sandbox_browser_navigate'] },
      catalog
    );
    expect(saved.tools).toContain('sandbox_browser_navigate');
    expect(saved.tools).not.toContain('log_search');
    expect(saved.allowedActions).toEqual(['sandbox_browser_navigate', 'card_create']);
  });

  it('are left out of the count of what its author chose', () => {
    expect(withoutGiven(['jira_search', 'card_create', 'sandbox_browser_navigate'])).toEqual([
      'jira_search',
      'sandbox_browser_navigate',
    ]);
  });
});
