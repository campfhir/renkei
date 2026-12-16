/**
 * invariant: the worker runs one server process per (checkout, server,
 * editor) as the checkout's own uid and relays its JSON-RPC to the
 * browser, whose Monaco is the language client.
 *
 * security: the worker owns the lifecycle (`initialize`, `shutdown`,
 * `exit`), so a client can neither re-initialise a server against another
 * root nor leave one hanging.
 *
 * why: nothing here touches disk or a process (apps/worker-sandbox's
 * lsp-sessions.ts does). The web app and the worker share this so a
 * refused message is refused the same way on both sides.
 */

import { isRecord } from '@renkei/guards';

/** invariant: a server the image may carry; `lsp/languages` says which ones this worker actually has. */
export interface LanguageServerSpec {
  id: LanguageServerId;

  label: string;
  /** invariant: Monaco language ids, as the pane's `languageForPath` gives them. */
  languages: readonly string[];
  /** invariant: looked up on the caller's PATH; absent there means the language has no server here. */
  command: string;
  /** invariant: `${HOME}` and `${SESSION}` are filled per session (`serverArgs`). */
  args: readonly string[];
}

export const LANGUAGE_SERVER_IDS = [
  'typescript',
  'python',
  'java',
  'sql',
  'clangd',
  'go',
  'rust',
  'r',
  'bash',
] as const;

export type LanguageServerId = (typeof LANGUAGE_SERVER_IDS)[number];

export const LANGUAGE_SERVERS: readonly LanguageServerSpec[] = [
  {
    id: 'typescript',
    label: 'TypeScript',
    languages: ['typescript', 'javascript'],
    command: 'typescript-language-server',
    args: ['--stdio'],
  },
  {
    id: 'python',
    label: 'Pyright',
    languages: ['python'],
    command: 'pyright-langserver',
    args: ['--stdio'],
  },
  {
    id: 'java',
    label: 'Eclipse JDT',
    languages: ['java'],
    command: 'jdtls',
    // why: its index and metadata live under the caller's own cache, one
    // directory per session, never in the checkout.
    args: ['-data', '${HOME}/.cache/jdtls/${SESSION}'],
  },
  {
    id: 'sql',
    label: 'SQL',
    languages: ['sql', 'pgsql', 'mysql'],
    command: 'sql-language-server',
    args: ['up', '--method', 'stdio'],
  },
  {
    id: 'clangd',
    label: 'clangd',
    languages: ['c', 'cpp'],
    command: 'clangd',
    args: ['--background-index', '--log=error'],
  },
  { id: 'go', label: 'gopls', languages: ['go'], command: 'gopls', args: [] },
  { id: 'rust', label: 'rust-analyzer', languages: ['rust'], command: 'rust-analyzer', args: [] },
  {
    id: 'r',
    label: 'R',
    languages: ['r'],
    command: 'R',
    args: ['--slave', '-e', 'languageserver::run()'],
  },
  {
    id: 'bash',
    label: 'Bash',
    languages: ['shell'],
    command: 'bash-language-server',
    args: ['start'],
  },
];

export function isLanguageServerId(value: unknown): value is LanguageServerId {
  return LANGUAGE_SERVER_IDS.some((id) => id === value);
}

export function languageServerSpec(id: LanguageServerId): LanguageServerSpec {
  return LANGUAGE_SERVERS.find((spec) => spec.id === id)!;
}

export function languageServerFor(monacoLanguage: string): LanguageServerSpec | null {
  return LANGUAGE_SERVERS.find((spec) => spec.languages.includes(monacoLanguage)) ?? null;
}

/**
 * vendor: the protocol's own language id is finer than Monaco's: a `.tsx`
 * is `typescriptreact` to a TypeScript server, and a server told
 * `typescript` for it parses the JSX as type assertions.
 */
export function lspLanguageIdFor(path: string, monacoLanguage: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.tsx')) return 'typescriptreact';
  if (lower.endsWith('.jsx')) return 'javascriptreact';
  if (monacoLanguage === 'pgsql' || monacoLanguage === 'mysql') return 'sql';
  return monacoLanguage;
}

export function serverArgs(
  spec: LanguageServerSpec,
  values: { home: string; session: string }
): string[] {
  return spec.args.map((arg) =>
    arg.replaceAll('${HOME}', values.home).replaceAll('${SESSION}', values.session)
  );
}

/** invariant: per checkout, across its editors and languages. */
export const LSP_MAX_SESSIONS_PER_WORKSPACE = 6;
/** invariant: per worker, all checkouts together. */
export const LSP_MAX_SESSIONS = 48;
/** invariant: idle means nobody has spoken to the session or listened on it. */
export const LSP_IDLE_MS = 10 * 60_000;
/** why: a Java server indexing a large tree needs most of this for `initialize`. */
export const LSP_INIT_TIMEOUT_MS = 90_000;
/** why: one message either way; a whole-file `didChange` of the largest editable file fits with room. */
export const LSP_MESSAGE_MAX_BYTES = 4 * 1_048_576;
/** invariant: messages a server produced while no editor was listening; beyond this the oldest go. */
export const LSP_BUFFER_MAX_MESSAGES = 2_000;
/** why: an editor's own id for its sessions, so a second tab of the same chat gets servers of its own. */
export const LSP_CLIENT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

/** security: the worker alone sends these: a client that could send them could re-root or orphan a server. */
const LIFECYCLE_METHODS = new Set([
  'initialize',
  'initialized',
  'shutdown',
  'exit',
  'workspace/didChangeWorkspaceFolders',
]);

export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

/**
 * why: a method may nest a file URI anywhere: the document of a request,
 * the target of a rename, a related location.
 */
export function fileUrisIn(value: unknown, found: string[] = [], depth = 0): string[] {
  if (depth > 12) return found;
  if (Array.isArray(value)) {
    for (const entry of value) fileUrisIn(entry, found, depth + 1);
  } else if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (
        (key === 'uri' || key === 'targetUri' || key === 'oldUri' || key === 'newUri') &&
        typeof entry === 'string'
      ) {
        found.push(entry);
      } else {
        fileUrisIn(entry, found, depth + 1);
      }
    }
  }
  return found;
}

export function uriInsideRoot(uri: string, rootUri: string): boolean {
  if (!uri.startsWith('file://')) return true; // why: not a file at all: a server's own scheme, left to it.
  const root = rootUri.endsWith('/') ? rootUri : `${rootUri}/`;
  if (uri !== rootUri && !uri.startsWith(root)) return false;
  const path = uri.slice(root.length);
  return !path
    .split('/')
    .some((segment) => segment === '..' || segment === '%2E%2E' || segment === '%2e%2e');
}

/**
 * why: beyond the checks here the message is the client's business; a
 * method the server does not know earns the server's own error back.
 */
export function validateClientMessage(
  value: unknown,
  rootUri: string
): { ok: true; message: JsonRpcMessage } | { ok: false; message: string } {
  if (!isRecord(value) || value.jsonrpc !== '2.0') {
    return { ok: false, message: 'A message is a JSON-RPC 2.0 object.' };
  }
  const method = value.method;
  const hasId = 'id' in value && value.id !== undefined;
  const isResponse = method === undefined && hasId && ('result' in value || 'error' in value);
  if (method !== undefined) {
    if (typeof method !== 'string' || !method) {
      return { ok: false, message: 'A method is a non-empty string.' };
    }
    if (LIFECYCLE_METHODS.has(method)) {
      return { ok: false, message: `${method} is the worker’s to send, not the editor’s.` };
    }
    if (hasId && typeof value.id !== 'number' && typeof value.id !== 'string') {
      return { ok: false, message: 'A request id is a number or a string.' };
    }
  } else if (!isResponse) {
    return { ok: false, message: 'A message is a request, a notification or a response.' };
  }
  const id = value.id;
  if (id !== undefined && id !== null && typeof id !== 'number' && typeof id !== 'string') {
    return { ok: false, message: 'A message id is a number, a string or null.' };
  }
  const outside = fileUrisIn(value.params ?? value.result).find(
    (uri) => !uriInsideRoot(uri, rootUri)
  );
  if (outside) {
    return { ok: false, message: `${outside} is outside the checkout.` };
  }
  // security: rebuilt field by field, typed, rather than the wire object trusted whole.
  const message: JsonRpcMessage = { jsonrpc: '2.0' };
  if (id !== undefined) message.id = id;
  if (typeof method === 'string') message.method = method;
  if ('params' in value) message.params = value.params;
  if ('result' in value) message.result = value.result;
  if ('error' in value) message.error = value.error;
  return { ok: true, message };
}
