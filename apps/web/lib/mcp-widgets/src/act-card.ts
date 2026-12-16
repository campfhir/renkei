/**
 * why: types only, imported by the server's previews
 * (lib/mcp-tools/previews/) and by the card's renderers, so the two sides
 * cannot disagree about a field without the compiler saying so.
 *
 * why: a card per kind of act, not one card for all. An argument list
 * ("Page id: 98765, Draft: false") makes a person do the translating from
 * parameters back to the act, so each kind is drawn the way the thing it
 * changes looks: a comment as a comment, a transition as a status going
 * from one lozenge to another, a commit as a list of files.
 *
 * invariant: there is no fallback that prints the arguments, and a test
 * fails when an act tool has no card. Every card carries the same shell
 * and the same footer, so the cards read as one family.
 */

export type Tone = 'positive' | 'neutral' | 'caution' | 'danger';

export type IconName =
  | 'comment'
  | 'check'
  | 'cross'
  | 'arrow'
  | 'clock'
  | 'link'
  | 'user'
  | 'users'
  | 'doc'
  | 'folder'
  | 'branch'
  | 'commit'
  | 'calendar'
  | 'mail'
  | 'play'
  | 'stop'
  | 'flag'
  | 'trash'
  | 'tag'
  | 'gear'
  | 'sprint'
  | 'merge'
  | 'bell'
  | 'upload';

/** invariant: named the way a person says it: `PROJ-12` and what it is. */
export interface Ref {
  label: string;
  title?: string;
  context?: string;
}

export interface Editable {
  key: string;
  label: string;
  multiline?: boolean;
}

/**
 * why: a document the act sends that is too long, or in a form (XML) a
 * person cannot read on a card, is opened in a new tab instead of drawn.
 */
export interface DocLink {
  href: string;
  /** example: "Open ADT In.xml". */
  label: string;
}

export interface Row {
  label: string;
  value?: string;
  from?: string;
  add?: string[];
  remove?: string[];
  block?: boolean;

  link?: DocLink;
}

export interface Person {
  name: string;
  detail?: string;
  kind?: 'user' | 'group' | 'email';
}

export interface FileChange {
  path: string;
  status: 'add' | 'modify' | 'delete';
  lines?: number;
  /** invariant: only when there is one file and it is short. */
  peek?: string;
}

export interface Attendee {
  name: string;
  optional?: boolean;
  removed?: boolean;
}

export type CommentBody = {
  kind: 'comment';
  mode: 'add' | 'edit' | 'delete' | 'resolve' | 'reopen' | 'task' | 'note';
  on: Ref;
  /** invariant: set only when the words can be edited. */
  bodyKey?: string;
  body?: string;
  /** example: "Internal note", "Reply", "Inline": who sees it and how it is attached. */
  badges?: string[];

  anchor?: { file?: string; line?: number; text?: string };
  commentId?: string;
  /** invariant: the id is never shown. */
  commentLabel?: string;
};

export type VerdictBody = {
  kind: 'verdict';
  verdict: 'approve' | 'changes' | 'decline' | 'close' | 'unapprove' | 'unchange';
  pullRequest: Ref;
  bodyKey?: string;
  body?: string;
};

export type TransitionBody = {
  kind: 'transition';
  subject?: Ref;
  query?: string;
  /** example: what the status is of: "Status", "Page status", "Task". */
  field: string;
  from?: string;
  to: string;
  noteKey?: string;
  note?: string;
};

export type WorklogBody = {
  kind: 'worklog';
  mode: 'log' | 'delete';
  on: Ref;
  duration?: string;
  started?: string;
  worklogId?: string;
  /** invariant: the id is never shown. */
  worklogLabel?: string;
  bodyKey?: string;
  body?: string;
};

export type LinkBody = {
  kind: 'link';
  mode: 'create' | 'delete';
  from?: Ref;
  relation: string;
  to?: Ref;
  url?: { href: string; title: string };
  linkId?: string;
  /** invariant: the id is never shown. */
  linkLabel?: string;
};

export type AccessBody = {
  kind: 'access';
  mode: 'grant' | 'revoke' | 'invite' | 'add' | 'remove' | 'watch' | 'unwatch' | 'share';
  who: Person[];
  level?: string;
  on: Ref;
  /** example: link options, expiry, a message to the people. */
  details?: { label: string; value: string }[];
  bodyKey?: string;
  body?: string;
};

export type DocumentBody = {
  kind: 'document';
  mode: 'create' | 'update' | 'append' | 'publish' | 'delete';
  type: string;
  titleKey?: string;
  title?: string;
  location?: string[];
  status?: string;
  bodyKey?: string;
  body?: string;
  bodyLabel?: string;

  link?: DocLink;
  versionNote?: string;
  unchanged?: string;
};

export type FileItem = { name: string; path?: string; type: 'file' | 'folder' | 'attachment' };

export type FileOpBody = {
  kind: 'fileop';
  mode: 'create' | 'move' | 'rename' | 'copy' | 'delete' | 'attach';
  items: FileItem[];
  to?: { name?: string; path?: string };
  note?: string;
  details?: { label: string; value: string }[];
};

export type ChangeBody = {
  kind: 'change';
  subject: Ref;
  rows: Row[];
  notes?: string[];
};

export type CommitBody = {
  kind: 'commit';
  repo: string;
  branch: string;
  messageKey: string;
  message: string;
  files: FileChange[];
  omitted?: number;
};

export type BranchBody = {
  kind: 'branch';
  mode: 'create' | 'delete';
  repo: string;
  name: string;
  base?: string;
};

export type PipelineBody = {
  kind: 'pipeline';
  mode: 'stop' | 'cancel' | 'rerun';
  repo: string;
  run: string;
  ref?: string;
};

export type SprintBody = {
  kind: 'sprint';
  mode: 'create' | 'complete' | 'move' | 'remove';
  sprint?: {
    name?: string;
    id?: string;
    board?: string;
    start?: string;
    end?: string;
    goal?: string;
  };
  issues?: string[];
};

export type EventBody = {
  kind: 'event';
  mode: 'create' | 'update' | 'respond' | 'delete';
  subject?: string;
  start?: string;
  end?: string;
  timezone?: string;
  where?: string;
  online?: boolean;
  recurrence?: string;
  attendees?: Attendee[];
  response?: 'accept' | 'tentative' | 'decline';
  scope?: string;
  bodyKey?: string;
  body?: string;
  /** why: fields an update leaves alone are not shown; this says it. */
  note?: string;
};

export type MailboxBody = {
  kind: 'mailbox';
  mode:
    | 'read'
    | 'unread'
    | 'flag'
    | 'unflag'
    | 'complete'
    | 'categorize'
    | 'move'
    | 'archive'
    | 'folder-create'
    | 'folder-rename'
    | 'folder-delete'
    | 'bulk';
  messages?: string;
  folder?: string;
  to?: string;
  categories?: { add?: string[]; remove?: string[]; replace?: string[] };
  filters?: { label: string; value: string }[];
};

export type ActBody =
  | CommentBody
  | VerdictBody
  | TransitionBody
  | WorklogBody
  | LinkBody
  | AccessBody
  | DocumentBody
  | FileOpBody
  | ChangeBody
  | CommitBody
  | BranchBody
  | PipelineBody
  | SprintBody
  | EventBody
  | MailboxBody;

export interface ActCardSpec {
  verb: string;
  tone?: Tone;
  icon: IconName;
  /** example: "Comment on PROJ-12". */
  title: string;
  /** example: the system and place, "Jira · Acme". */
  subtitle?: string;
  confirmLabel?: string;
  editable?: Editable[];
  body: ActBody;
}

export interface ActCard extends ActCardSpec {
  /** why: tells the card bundle this is its payload, and not an older card's. */
  kind: 'act';
  previewId: string;
  confirmTool: string;
  confirmArgs: Record<string, unknown>;
}
