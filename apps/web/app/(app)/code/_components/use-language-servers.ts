'use client';

/**
 * why: held by use-code-pane.ts rather than the editor, because the editor
 * remounts as the pane moves between a column and a tab and a server should not
 * be started again each time. The client id is kept per space in
 * sessionStorage, so a reload gets its still-running servers back from the
 * worker rather than starting them again.
 *
 * invariant: one server per language the sandbox worker has one for, started
 * the first time a file of that language is shown in Monaco, kept for the
 * pane's lifetime and shared by every open file of the language. Before `GET
 * …/lsp` says the worker has the server and the checkout is ready, and for a
 * language with no server, the file gets the tokenizer alone.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor';
// why: the package's index reaches node built-ins (the egress guard); the
// browser takes the registry alone.
import { languageServerFor, lspLanguageIdFor } from '@renkei/connector-sandbox/lsp';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { languageForPath } from '@/lib/code/language';
import { paneLanguageId } from '@/lib/monaco/pane-languages';
import { LspClient } from '@/lib/lsp/client';
import {
  attachLanguageServer,
  type LanguageServerAttachment,
  type MonacoApi,
} from '@/lib/lsp/monaco';
import type { LspServerCapabilities } from '@/lib/lsp/protocol';

export type LanguageServerStatus =
  | { state: 'unavailable'; label: string }
  | { state: 'starting'; label: string }
  | { state: 'ready'; label: string; name?: string }
  | { state: 'failed'; label: string; detail: string }
  | { state: 'exited'; label: string; detail: string };

export interface LanguageServersHandle {
  /**
   * invariant: null when nothing applies (no server is defined, or no checkout
   * yet).
   */
  statusFor: (language: string) => LanguageServerStatus | null;
  editorMounted: (monaco: MonacoApi, editor: Monaco.editor.IStandaloneCodeEditor) => void;
  editorUnmounted: (editor: Monaco.editor.IStandaloneCodeEditor) => void;
  modelShown: (model: Monaco.editor.ITextModel, path: string, language: string) => void;
  closed: (path: string) => void;
  saved: (path: string) => void;
  retry: (language: string) => void;
  /** invariant: now if the file is the one on screen, else once it is shown. */
  revealAt: (path: string, range: Monaco.IRange) => void;
}

interface Availability {
  available: string[];
  ready: boolean;
}

interface OpenedSession {
  id: string;
  server: string;
  rootUri: string;
  capabilities: LspServerCapabilities;
  serverInfo: { name?: string } | null;
}

interface Entry {
  client: LspClient | null;
  attachment: LanguageServerAttachment | null;
  pending: Shown[];
}

interface Shown {
  model: Monaco.editor.ITextModel;
  path: string;
  language: string;
}

interface Reveal {
  path: string;
  range: Monaco.IRange;
}

function clientIdFor(base: string): string {
  const key = `code-pane:lsp-client:${base}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
  } catch {
    // why: no storage: a fresh id, then.
  }
  const id = `ed-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  try {
    sessionStorage.setItem(key, id);
  } catch {
    // why: not remembered; a reload starts servers afresh.
  }
  return id;
}

/** invariant: what code-monaco.tsx passes as `path`. */
export function modelPath(path: string): string {
  return `file:///${path}`;
}

/**
 * vendor: the registered editor opener is one per Monaco; this is the pane it
 * currently serves.
 */
let currentOpener:
  ((resource: Monaco.Uri, selection?: Monaco.IRange | Monaco.IPosition) => boolean) | null = null;
let openerRegistered = false;

export function useLanguageServers({
  base,
  enabled,
  checkoutReady,
  openFile,
}: {
  base: string;
  /** invariant: nothing is asked before the pane is on screen. */
  enabled: boolean;
  checkoutReady: boolean;
  openFile: (path: string) => void;
}): LanguageServersHandle {
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [statuses, setStatuses] = useState<Record<string, LanguageServerStatus>>({});
  const monacoRef = useRef<MonacoApi | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const entries = useRef(new Map<string, Entry>());
  const shown = useRef(new Map<string, Shown>());
  const reveal = useRef<Reveal | null>(null);
  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;
  const clientId = useMemo(
    () => (typeof window === 'undefined' ? 'ssr' : clientIdFor(base)),
    [base]
  );

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void getJson<Availability>(`${base}/lsp`).then((result) => {
      if (cancelled) return;
      setAvailability(result.data ?? { available: [], ready: false });
    });
    return () => {
      cancelled = true;
    };
  }, [base, enabled, checkoutReady]);

  const setStatus = useCallback((server: string, status: LanguageServerStatus) => {
    setStatuses((current) => ({ ...current, [server]: status }));
  }, []);

  const revealIfPending = useCallback((path: string) => {
    const editor = editorRef.current;
    const pending = reveal.current;
    if (!editor || !pending || pending.path !== path) return;
    const model = editor.getModel();
    if (!model || model.uri.path !== `/${path}`) return;
    reveal.current = null;
    editor.setSelection(pending.range);
    editor.revealRangeInCenter(pending.range);
    editor.focus();
  }, []);

  const revealAt = useCallback(
    (path: string, range: Monaco.IRange) => {
      reveal.current = { path, range };
      revealIfPending(path);
    },
    [revealIfPending]
  );

  const loadModel = useCallback(
    async (path: string): Promise<Monaco.editor.ITextModel | null> => {
      const monaco = monacoRef.current;
      if (!monaco) return null;
      const uri = monaco.Uri.parse(modelPath(path));
      const existing = monaco.editor.getModel(uri);
      if (existing) return existing;
      const result = await getJson<{ text: string; binary: boolean }>(
        `${base}/files?path=${encodeURIComponent(path)}`
      );
      if (!result.data || result.data.binary) return null;
      // why: a model here was made between the fetch and now by the editor
      // showing the file.
      return (
        monaco.editor.getModel(uri) ??
        monaco.editor.createModel(result.data.text, paneLanguageId(languageForPath(path)), uri)
      );
    },
    [base]
  );

  const start = useCallback(
    async (server: string, label: string, languages: readonly string[]) => {
      const entry: Entry = { client: null, attachment: null, pending: [] };
      entries.current.set(server, entry);
      setStatus(server, { state: 'starting', label });
      const opened = await sendJsonFull<{ session: OpenedSession }>(`${base}/lsp`, 'POST', {
        server,
        clientId,
      });
      // why: the pane may have moved on (unmounted, or a retry replaced this
      // entry).
      if (entries.current.get(server) !== entry) return;
      const monaco = monacoRef.current;
      if (!opened.data?.session || !monaco) {
        entries.current.delete(server);
        setStatus(server, {
          state: 'failed',
          label,
          detail: opened.error ?? 'The language server could not be started.',
        });
        return;
      }
      const session = opened.data.session;
      const client = new LspClient({
        url: `${base}/lsp/${session.id}`,
        server,
        rootUri: session.rootUri,
        capabilities: session.capabilities,
      });
      client.onExit((info) => {
        if (entries.current.get(server) !== entry) return;
        entry.attachment?.dispose();
        client.dispose();
        entries.current.delete(server);
        const said = info.stderr.trim().split('\n').filter(Boolean).slice(-1)[0] ?? '';
        setStatus(server, {
          state: 'exited',
          label,
          detail:
            said || (info.signal ? `killed (${info.signal})` : `exit code ${info.code ?? '?'}`),
        });
      });
      client.connect();
      const attachment = attachLanguageServer({
        monaco,
        client,
        languages: languages.map(paneLanguageId),
        modelUriForPath: (path) => monaco.Uri.parse(modelPath(path)),
        loadModel,
      });
      entry.client = client;
      entry.attachment = attachment;
      for (const waiting of entry.pending.splice(0)) {
        if (!waiting.model.isDisposed()) {
          attachment.syncModel(
            waiting.model,
            waiting.path,
            lspLanguageIdFor(waiting.path, waiting.language)
          );
        }
      }
      setStatus(server, { state: 'ready', label, name: session.serverInfo?.name });
    },
    [base, clientId, loadModel, setStatus]
  );

  const modelShown = useCallback(
    (model: Monaco.editor.ITextModel, path: string, language: string) => {
      shown.current.set(path, { model, path, language });
      revealIfPending(path);
      const spec = languageServerFor(language);
      if (!spec || !availability?.ready || !availability.available.includes(spec.id)) return;
      const entry = entries.current.get(spec.id);
      if (entry?.attachment) {
        entry.attachment.syncModel(model, path, lspLanguageIdFor(path, language));
        return;
      }
      if (entry) {
        if (!entry.pending.some((waiting) => waiting.path === path)) {
          entry.pending.push({ model, path, language });
        }
        return;
      }
      const status = statuses[spec.id];
      // invariant: a server that failed or exited is not started again unasked;
      // Retry in the status line does that.
      if (status?.state === 'failed' || status?.state === 'exited') return;
      const fresh: Entry = { client: null, attachment: null, pending: [{ model, path, language }] };
      entries.current.set(spec.id, fresh);
      void start(spec.id, spec.label, spec.languages).then(() => {
        // why: `start` made its own entry; the models queued on this one, if
        // any were, are picked up by the next `modelShown`.
      });
    },
    [availability, revealIfPending, start, statuses]
  );

  // why: the worker's answer may arrive after files are already on screen.
  useEffect(() => {
    if (!availability?.ready) return;
    for (const entry of [...shown.current.values()]) {
      if (!entry.model.isDisposed()) modelShown(entry.model, entry.path, entry.language);
    }
    // why: modelShown changes identity with `statuses` too; running this on
    // every status change would be harmless but pointless.
  }, [availability]);

  const editorMounted = useCallback(
    (monaco: MonacoApi, editor: Monaco.editor.IStandaloneCodeEditor) => {
      monacoRef.current = monaco;
      editorRef.current = editor;
      currentOpener = (resource, selection) => {
        if (resource.scheme !== 'file') return false;
        const path = resource.path.replace(/^\//, '');
        if (!path) return false;
        const range: Monaco.IRange | undefined = selection
          ? 'startLineNumber' in selection
            ? selection
            : {
                startLineNumber: selection.lineNumber,
                startColumn: selection.column,
                endLineNumber: selection.lineNumber,
                endColumn: selection.column,
              }
          : undefined;
        const current = editorRef.current;
        const model = current?.getModel();
        if (current && model && model.uri.toString() === resource.toString()) {
          if (range) {
            current.setSelection(range);
            current.revealRangeInCenter(range);
          }
          current.focus();
          return true;
        }
        reveal.current = range ? { path, range } : null;
        openFileRef.current(path);
        return true;
      };
      if (!openerRegistered) {
        openerRegistered = true;
        monaco.editor.registerEditorOpener({
          openCodeEditor: (_source, resource, selection) =>
            currentOpener ? currentOpener(resource, selection) : false,
        });
      }
    },
    []
  );

  const editorUnmounted = useCallback((editor: Monaco.editor.IStandaloneCodeEditor) => {
    if (editorRef.current === editor) editorRef.current = null;
  }, []);

  const closed = useCallback((path: string) => {
    shown.current.delete(path);
    for (const entry of entries.current.values()) {
      entry.attachment?.release(path);
      entry.pending = entry.pending.filter((waiting) => waiting.path !== path);
    }
  }, []);

  const saved = useCallback((path: string) => {
    for (const entry of entries.current.values()) entry.attachment?.saved(path);
  }, []);

  const retry = useCallback(
    (language: string) => {
      const spec = languageServerFor(language);
      if (!spec) return;
      const entry = entries.current.get(spec.id);
      entry?.attachment?.dispose();
      entry?.client?.dispose();
      entries.current.delete(spec.id);
      setStatuses((current) => {
        const next = { ...current };
        delete next[spec.id];
        return next;
      });
      // why: the next render's modelShown starts it; nudge it for what is on
      // screen now.
      const waiting = [...shown.current.values()].filter((entry) =>
        spec.languages.includes(entry.language)
      );
      if (waiting.length === 0) return;
      const fresh: Entry = { client: null, attachment: null, pending: waiting };
      entries.current.set(spec.id, fresh);
      void start(spec.id, spec.label, spec.languages);
    },
    [start]
  );

  const statusFor = useCallback(
    (language: string): LanguageServerStatus | null => {
      const spec = languageServerFor(language);
      if (!spec || !availability?.ready) return null;
      if (!availability.available.includes(spec.id))
        return { state: 'unavailable', label: spec.label };
      return statuses[spec.id] ?? { state: 'starting', label: spec.label };
    },
    [availability, statuses]
  );

  useEffect(() => {
    const live = entries.current;
    return () => {
      for (const entry of live.values()) {
        entry.attachment?.dispose();
        entry.client?.dispose();
      }
      live.clear();
      if (currentOpener) currentOpener = null;
    };
  }, []);

  return useMemo(
    () => ({
      statusFor,
      editorMounted,
      editorUnmounted,
      modelShown,
      closed,
      saved,
      retry,
      revealAt,
    }),
    [statusFor, editorMounted, editorUnmounted, modelShown, closed, saved, retry, revealAt]
  );
}
