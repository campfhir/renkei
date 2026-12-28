/**
 * How the code tools read in a chat's transcript: a plain name for each,
 * and for the clone step — the runner's own, not the model's — the
 * sentence forms a person expects ("Cloning the repository…", "Cloned
 * the repository"). Anything unnamed here falls back to the generic
 * tool naming. Pure; the icons live with the components.
 */

export interface CodeToolLabel {
  /** The name shown after "Called" / "Calling". */
  label: string;
  /**
   * The tool as an act on something: "Reading" / "Read", and what it acts
   * on when the call does not say ("a file"). A call that names its
   * subject reads "Read lib/config.ts"; one that does not, "Read a file".
   */
  act?: { doing: string; done: string; object: string };
  /**
   * What someone on this tool is doing right now, for a tool with no
   * `act` ("Checking what changed"), where "Calling Git status" would not read.
   */
  doing?: string;
  /** Full lines for the running, finished and failed states, when the tool reads better as a sentence. */
  pending?: string;
  done?: string;
  failed?: string;
}

const LABELS: Record<string, CodeToolLabel> = {
  code_clone: {
    label: 'Clone repository',
    pending: 'Cloning the repository',
    done: 'Cloned the repository',
    failed: 'The clone failed',
  },
  code_git_commit: { label: 'Commit' },
  code_git_push: { label: 'Push' },
  code_git_pull: { label: 'Pull' },
  code_git_status: { label: 'Git status', doing: 'Checking what changed' },
  code_git_log: { label: 'Git log', doing: 'Reading the history' },
  code_git_fetch: { label: 'Fetch' },
  code_git_branch: { label: 'Branches' },
  code_git_rebase: { label: 'Rebase' },
  code_git_merge: { label: 'Merge' },
  code_git_reset: { label: 'Reset' },
  code_git_stash: { label: 'Stash' },
  code_git_clean: { label: 'Clean untracked files' },
  code_git_sparse_checkout: { label: 'Sparse checkout' },
  code_previews: { label: 'Previews' },
  code_preview_start: { label: 'Start preview' },
  code_preview_stop: { label: 'Stop preview' },
  code_preview_logs: { label: 'Preview logs' },
  code_run: { label: 'Run command', act: { doing: 'Running', done: 'Ran', object: 'a command' } },
  code_edit_file: {
    label: 'Edit file',
    act: { doing: 'Editing', done: 'Edited', object: 'a file' },
  },
  code_write_file: {
    label: 'Write file',
    act: { doing: 'Writing', done: 'Wrote', object: 'a file' },
  },
  code_delete_file: {
    label: 'Delete file',
    act: { doing: 'Deleting', done: 'Deleted', object: 'a file' },
  },
  code_add_chat_file: {
    label: 'Add chat file',
    act: { doing: 'Adding', done: 'Started adding', object: 'a chat file' },
  },
  code_move_file: { label: 'Move file', act: { doing: 'Moving', done: 'Moved', object: 'a file' } },
  code_read_file: { label: 'Read file', act: { doing: 'Reading', done: 'Read', object: 'a file' } },
  code_grep: {
    label: 'Search code',
    doing: 'Searching the code',
    act: { doing: 'Searching for', done: 'Searched for', object: 'text in the code' },
  },
  code_find: { label: 'Find files' },
  code_ls: { label: 'List directory' },
  code_env_names: { label: 'Environment names' },
  code_services: { label: 'Services' },
  code_service_start: { label: 'Start service' },
  code_service_stop: { label: 'Stop service' },
  code_service_logs: { label: 'Service logs' },
  code_pipeline_variables: { label: 'Pipeline variables' },
  code_pipeline_set_variables: { label: 'Set pipeline variables' },
  code_pipeline_request_secrets: { label: 'Ask for pipeline secrets' },
  code_ci_blocks: { label: 'Building blocks' },
  code_pipeline_propose: { label: 'Propose pipeline' },
  code_pipeline_write: { label: 'Write pipeline file' },
  code_ci_block_draft: { label: 'Draft building block' },
  code_git_cleanup_branch: { label: 'Clean up branch' },
  code_pr_subscribe: { label: 'Watch pull request' },
  code_pr_unsubscribe: { label: 'Stop watching pull request' },
  code_pr_status: { label: 'Pull request status' },
  code_pr_merge: { label: 'Merge pull request' },
  code_salesforce_pull: { label: 'Pull from Salesforce' },
  code_salesforce_setup_pipeline: { label: 'Set up Salesforce deployment' },
  code_delegate: { label: 'Helper bot' },
  chat_delegate: { label: 'Helper bot' },
  execute_tools: {
    label: 'Work through steps',
    pending: 'Working through several steps',
    done: 'Worked through several steps',
    failed: 'Some steps did not finish',
  },
  chat_list_bots: {
    label: 'Look for a bot',
    pending: 'Looking for a bot that could help',
    done: 'Looked through your bots',
    failed: 'Your bots could not be listed',
  },
  chat_add_bot: { label: 'Add a bot to this chat' },
  chat_ask_agent: { label: 'Ask a bot' },
  chat_unavailable_tools: {
    label: 'Check what could be connected',
    pending: 'Checking what this chat could use',
    done: 'Checked what this chat could use',
    failed: 'What could be connected could not be read',
  },
  chat_offer_connectors: {
    label: 'Offer a connector',
    pending: 'Offering a connector',
    done: 'Offered a connector',
    failed: 'The connector could not be offered',
  },
  chat_show_mockup: {
    label: 'Show mockup',
    pending: 'Drawing a mockup',
    done: 'Showed a mockup',
    failed: 'The mockup did not build',
  },
  powerbi_show_visual: {
    label: 'Show Power BI visual',
    pending: 'Querying Power BI for a chart',
    done: 'Showed a Power BI visual',
    failed: 'The Power BI visual could not be shown',
  },
  mirth_show_statistics: {
    label: 'Show Mirth statistics',
    pending: 'Reading Mirth statistics for a chart',
    done: 'Showed Mirth statistics',
    failed: 'The Mirth statistics could not be shown',
  },
  chat_show_chart: {
    label: 'Show chart',
    pending: 'Drawing a chart',
    done: 'Showed a chart',
    failed: 'The chart could not be drawn',
  },
  bitbucket_create_pull_request: { label: 'Open pull request' },
  bitbucket_create_pull_request_preview: { label: 'Open pull request' },
  bitbucket_create_pull_request_confirm: { label: 'Open pull request' },
  bitbucket_merge_pull_request: { label: 'Merge pull request' },
  github_create_pull_request: { label: 'Open pull request' },
  github_create_pull_request_preview: { label: 'Open pull request' },
  github_create_pull_request_confirm: { label: 'Open pull request' },
  github_merge_pull_request: { label: 'Merge pull request' },
};

export function codeToolLabel(name: string): CodeToolLabel | null {
  return LABELS[name] ?? null;
}

/** Which git glyph a tool call gets, by what its name says it does; null for anything else. */
export function gitGlyphFor(
  name: string
):
  | 'clone'
  | 'commit'
  | 'push'
  | 'pull'
  | 'branch'
  | 'checkout'
  | 'merge'
  | 'rebase'
  | 'stash'
  | 'pullRequest'
  | null {
  if (name === 'code_clone' || name.includes('clone')) return 'clone';
  if (name.includes('pull_request') || name.includes('pullrequest')) {
    return name.includes('merge') ? 'merge' : 'pullRequest';
  }
  if (name.includes('commit')) return 'commit';
  if (name.includes('push')) return 'push';
  if (name.includes('pull')) return 'pull';
  if (name.includes('merge')) return 'merge';
  if (name.includes('rebase')) return 'rebase';
  if (name.includes('stash')) return 'stash';
  if (name.includes('checkout')) return 'checkout';
  if (name.includes('fetch')) return 'pull';
  if (name.includes('reset') || name.includes('log')) return 'commit';
  if (name.includes('branch') || name === 'code_git_status') return 'branch';
  return null;
}
