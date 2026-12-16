/**
 * invariant: a step names an anchor and an element carries it as
 * `data-coach="<anchor>"` through `coachAnchor()`. Add an anchor here
 * first, then to the element, then to a tour.
 *
 * why: the list is closed so that `tours.test.ts` can check every step's
 * target against it. Renaming or removing an anchor then breaks at
 * unit-test time rather than as a step that quietly stops pointing at
 * anything.
 *
 * invariant: a name says where the element lives (`nav-`, `chat-`…) and
 * what it is, never how it looks. A button that becomes a link keeps its
 * anchor.
 */
export const COACH_ANCHORS = [
  'nav-menu-button',
  'nav-search',
  'nav-workspace',
  'nav-chat',
  'nav-account',
  'account-tutorials',
  'home-feed',
  'agents-new',
  'agents-import',
  'agents-list',
  'chat-composer',
  'chat-tools',
  'chat-model',
  'chat-send',
  /** invariant: on the starter cards, or on the list when there are none. */
  'connectors-add',
  'connectors-endpoint',
  'admin-sections',

  'builder-name',
  'builder-canvas',
  'builder-tools',
  'builder-triggers',
  /** invariant: rendered twice, for the phone and for the desktop. */
  'builder-save',

  'agent-edit',
  'agent-share',
  'agent-run-now',
  'agent-runs-card',
  'runs-filters',
  'runs-search',

  'knowledge-search',
  'knowledge-sources',
  /** invariant: on the shares list, or on the folder view once one is open. */
  'files-browser',
  'files-toolbar',

  /** invariant: only there when the org has storage. */
  'chat-attach',
  'chat-prompt',
  /** invariant: only there when the org has a voice service. */
  'chat-voice',
  'chat-more',
  'chat-permission-card',

  'spaces-new',
  'space-chats',
  'space-knowledge-tab',
  'space-settings-tab',
  'prompts-new',
  /** invariant: only the owner has it. */
  'library-share',
  /** invariant: only there for someone who may edit the library. */
  'library-new-prompt',
  'memory-add',
  'code-new',
  'code-repo-search',
  'code-instructions',
  'code-tree-new-file',
  'notebook-view-switch',
  'notebook-kernel',
  /** invariant: only there for someone who may run the notebook. */
  'notebook-packages',
  /** invariant: only there for someone who may run the notebook, while nothing runs. */
  'notebook-run-all',

  'notifications-preferences-link',
  /** invariant: only there while something is unread. */
  'notifications-mark-all',
  /** invariant: on the sidebar on a wide screen, on the section list on a phone. */
  'prefs-sections',
  'prefs-appearance',
  /** invariant: only there when the org has a voice service. */
  'prefs-voice',
  /** invariant: on two cards, one for chats and one for code spaces. */
  'prefs-default-tools',
  'prefs-permissions',
  'prefs-high-risk',
  'prefs-notifications',
  'batch-jobs-new',
  'batch-jobs-schedules',
  'utilization-period',
  'utilization-stats',
  'logs-levels',
  'logs-search',
  'about-changelog',
  'tutorials-switch',

  // invariant: a card anchor sits on the whole card (or the product's panel
  // inside a suite card); the others on the controls inside it that a first
  // connection goes through. A control only there before connecting (the
  // capability picker, the Connect button) is absent once connected, and
  // its step then shows centred.
  'connectors-search',
  'card-jira',
  /** invariant: on the picker, or on the authorized list once connected. */
  'jira-scopes',
  'jira-connect',
  'card-jsm',
  'jsm-scopes',
  'jsm-connect',
  'card-confluence',
  'confluence-scopes',
  'confluence-connect',
  'card-jira-admin',
  'jira-admin-scopes',
  'jira-admin-connect',
  'card-entra-developer',
  'entra-developer-scopes',
  'entra-developer-connect',
  'card-fabric',
  'fabric-scopes',
  'fabric-connect',
  'card-powerbi',
  'powerbi-scopes',
  'powerbi-connect',
  'card-salesforce',
  'salesforce-scopes',
  'salesforce-connect',
  /** invariant: there is one such card per org. */
  'card-salesforce-admin',
  'salesforce-admin-scopes',
  'salesforce-admin-connect',
  'card-bitbucket',
  'bitbucket-scopes',
  'bitbucket-connect',
  'card-github',
  'github-scopes',
  'github-connect',
  'card-microsoft',
  'microsoft-products',
  /** invariant: on Connect, which reads Re-authorize once connected. */
  'microsoft-connect',
  /** invariant: only there once connected. */
  'outlook-indexing',
  'card-webex',
  'webex-scopes',
  'webex-connect',
  /** invariant: only there once connected. */
  'webex-watch-spaces',
  'card-zoom',
  'zoom-scopes',
  'zoom-connect',
  'card-onbase',
  'onbase-connect',
  'card-onbase-admin',
  'onbase-admin-connect',
  'card-fileshares',
  'fileshares-list',
  'card-mirth',
  'mirth-list',
  'card-admanager',
  'admanager-list',
  'card-secrets',
  'secrets-add',

  // invariant: one tour per area of the organization console; each area's
  // first anchor is what its tour requires.
  'admin-connectors-search',
  'admin-connectors-list',
  /** invariant: on the registration form, or on the note that the connector needs none. */
  'admin-connector-form',
  'admin-connector-availability',
  'admin-connector-audience',
  /** invariant: on the list, or on its empty note. */
  'admin-shares-list',
  'admin-shares-new',
  /** invariant: on the list, or on its empty note. */
  'admin-mirth-list',
  'admin-mirth-new',
  /** invariant: on the list, or on its empty note. */
  'admin-admanager-list',
  'admin-admanager-new',
  'admin-sites-atlassian',
  'admin-sites-indexed',
  'admin-models-list',
  'admin-models-add',
  'admin-storage-form',
  'admin-oversight-controls',
  'admin-oversight-org',
  'admin-oversight-retention',
  /** invariant: on the list, or on its empty note. */
  'admin-calendars-list',
  'admin-calendars-new',
  'admin-usage-period',
  'admin-usage-person',
  'admin-redaction-master',
  'admin-redaction-detectors',
  'admin-sanitizer-rules',
  'admin-sanitizer-scripts',
  'admin-settings-safety',
  'admin-settings-groups',
  'admin-settings-save',
  'admin-settings-identity',
  /** invariant: on the table, or on its empty note. */
  'admin-access-table',
  /** invariant: on the list, or on its empty note. */
  'admin-audit-list',
  /** invariant: on the list, or on its empty note. */
  'admin-events-list',
  'admin-events-filters',
  'admin-tutorials-tours',
  /** invariant: on the table, or on its empty note. */
  'admin-tutorials-people',
] as const;

export type CoachAnchor = (typeof COACH_ANCHORS)[number];

export function isCoachAnchor(value: unknown): value is CoachAnchor {
  return typeof value === 'string' && COACH_ANCHORS.some((anchor) => anchor === value);
}

export function coachAnchor(name: CoachAnchor): { 'data-coach': CoachAnchor } {
  return { 'data-coach': name };
}

export function coachSelector(name: CoachAnchor): string {
  return `[data-coach="${name}"]`;
}
