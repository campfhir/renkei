'use client';

/**
 * why: Monaco is loaded on demand (code-monaco.tsx), so a chat that never opens
 * the pane never downloads it. A touch screen gets a plain text area instead:
 * Monaco on a phone keyboard is a known bad time, and the text area is a
 * fraction of the bundle.
 *
 * invariant: the coloured text drawn beneath the text area shares every font
 * metric with it and scrolls with it, so the colours sit exactly under the
 * letters being typed. Nothing above this component knows which editor is
 * mounted.
 */

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, type KeyboardEvent, type UIEvent } from 'react';
import { codeText, useCodeTokens } from '@/components/code-tokens';
import { LoadingLine } from '@/components/skeleton';
import type { LanguageServersHandle } from './use-language-servers';
import type { CodePaneHandle } from './use-code-pane';
import { codeExtensions } from '@/lib/chat/code-languages';
import { offsetOfPlace } from '@/lib/chat/file-links';

const CodeMonaco = dynamic(() => import('./code-monaco'), {
  ssr: false,
  loading: () => <LoadingLine size="xs" className="p-3" label="Loading editor…" />,
});

export interface CodeEditorProps {
  path: string;
  language: string;
  value: string;
  readOnly: boolean;

  touch: boolean;
  /**
   * invariant: a place in this file to show, each time its `seq` changes. The
   * text area reads it; Monaco is told through `lsp` (the pane's `open`).
   */
  place?: CodePaneHandle['place'];
  /**
   * invariant: Monaco attaches the file to its language's server; the text area
   * has none.
   */
  lsp: LanguageServersHandle | null;
  onChange: (value: string) => void;
  onSave: () => void;
}

export default function CodeEditor(props: CodeEditorProps) {
  if (props.touch) return <TextAreaEditor {...props} />;
  const { place: _textAreaOnly, touch: _touch, ...monaco } = props;
  return <CodeMonaco {...monaco} />;
}

/** why: the keys a phone keyboard hides that code needs most. */
const ACCESSORY_KEYS: { label: string; insert: string; cursorBack?: number }[] = [
  { label: '⇥', insert: '  ' },
  { label: '{ }', insert: '{}', cursorBack: 1 },
  { label: '( )', insert: '()', cursorBack: 1 },
  { label: '[ ]', insert: '[]', cursorBack: 1 },
  { label: '=>', insert: '=>' },
  { label: ';', insert: ';' },
  { label: "'", insert: "''", cursorBack: 1 },
  { label: '"', insert: '""', cursorBack: 1 },
  { label: '`', insert: '``', cursorBack: 1 },
];

function TextAreaEditor({
  path,
  language,
  value,
  readOnly,
  place,
  onChange,
  onSave,
}: CodeEditorProps) {
  const area = useRef<HTMLTextAreaElement>(null);
  const backdrop = useRef<HTMLPreElement>(null);

  const placeSeq = place?.path === path ? place.seq : null;
  useEffect(() => {
    const element = area.current;
    if (!element || !place || placeSeq === null) return;
    const at = offsetOfPlace(element.value, place.line, place.column ?? 1);
    element.setSelectionRange(at, at);
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight) || 20;
    element.scrollTop = Math.max(0, (place.line - 1) * lineHeight - element.clientHeight / 3);
    // why: the effect runs for a new press (`seq`), not for every keystroke
    // after it.
  }, [placeSeq]);
  const extensions = useMemo(() => codeExtensions({ path }), [path]);
  const drawn = useCodeTokens(value, language, extensions);
  // invariant: the backdrop follows the text area's scroll, never the other way
  // round.
  const onScroll = (event: UIEvent<HTMLTextAreaElement>) => {
    const pre = backdrop.current;
    if (!pre) return;
    pre.scrollTop = event.currentTarget.scrollTop;
    pre.scrollLeft = event.currentTarget.scrollLeft;
  };

  const insert = (text: string, cursorBack = 0) => {
    const element = area.current;
    if (!element || readOnly) return;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    const next = value.slice(0, start) + text + value.slice(end);
    onChange(next);
    // why: the caret is put back after React re-renders, where typing
    // continues.
    requestAnimationFrame(() => {
      const at = start + text.length - cursorBack;
      element.setSelectionRange(at, at);
      element.focus();
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      onSave();
    } else if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      insert('  ');
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1 bg-white dark:bg-gray-950">
        <pre
          ref={backdrop}
          aria-hidden
          {...drawn.surface}
          className={`code-area-backdrop ${drawn.surface.className ?? ''}`}
        >
          {codeText(drawn, value)}
          {'\n'}
        </pre>
        <textarea
          ref={area}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          onScroll={onScroll}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          wrap="off"
          aria-label={`Contents of ${path}`}
          className="code-area-input"
        />
      </div>
      {!readOnly ? (
        <div
          role="toolbar"
          aria-label="Keys"
          className="flex gap-1.5 overflow-x-auto border-t border-gray-200 bg-gray-50 px-2 py-1.5 dark:border-gray-800 dark:bg-gray-900"
        >
          {ACCESSORY_KEYS.map((key) => (
            <button
              key={key.label}
              type="button"
              onClick={() => insert(key.insert, key.cursorBack)}
              className="h-9 min-w-9 shrink-0 rounded-md border border-gray-300 bg-white px-2.5 font-mono text-sm dark:border-gray-700 dark:bg-gray-950"
            >
              {key.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
