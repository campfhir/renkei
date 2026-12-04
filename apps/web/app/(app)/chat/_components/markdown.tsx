'use client';

/**
 * The model's Markdown, as a React tree — never as HTML: react-markdown
 * builds elements straight from the syntax tree, raw HTML in the source is
 * skipped rather than injected, and the only overrides are ones that make
 * the output safe and usable (links open elsewhere and never carry a
 * referrer, a reference to a file in the checkout opens it in the code
 * pane, code blocks copy, tables scroll instead of widening the page).
 * Each body cell also carries its column header as `data-label`, so on
 * narrow screens the stylesheet can stack a row into a "Header: value" card
 * instead of squeezing every column into a few characters' width. Copying
 * a selection that spans a table writes it back out as a Markdown table.
 *
 * A fenced code block is coloured by the grammar its fence names — the
 * app's one highlighter (components/code-tokens.tsx: TextMate grammars,
 * the person's VS Code theme), under the extra words in
 * lib/chat/code-languages.ts, so `postgres`, `ts`, `yml` and `env` all
 * colour — and shown as a card: a header naming the language, the code
 * beneath on the theme's own background, and a small Copy affordance
 * under it that is always there (a hover-only button is no button on a
 * phone). Untagged fences are never guessed at; a listing coloured as the
 * wrong language misleads.
 *
 * Line numbers are this person's Appearance preference
 * (useCodeLineNumbers, off by default). Every fenced block is drawn as
 * one <span class="chat-code-line"> per line regardless, with no "\n"
 * between them; a CSS counter numbers those spans when the preference is
 * on. Nothing about a line's number is ever a text node, so it never
 * rides along with the code when a person copies it, by the button below
 * the block or by selecting the text themselves.
 *
 * `variant="user"` is the same renderer for the person's own prompt
 * (message-list.tsx's UserMessage), so a fence or a backtick they typed
 * gets the identical card and monospace treatment a reply's does — with
 * one adjustment first: CommonMark treats a single newline inside a
 * paragraph as a soft break (rendered as a space), but every newline in a
 * typed prompt is a real Enter press and reads as a line break in the
 * composer already. `withHardBreaks` turns each of THOSE into a proper
 * hard break (two trailing spaces) before parsing, skipping the inside of
 * any fenced block, where a trailing space would corrupt the code.
 */

import { isValidElement, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { looksLikeSvg } from '@/lib/svg-image';
import SvgSaveButtons from './svg-save-buttons';
import remarkGfm from 'remark-gfm';
import { Icon, ICONS } from '@/components/icons';
import { useCodeLineNumbers } from '@/components/code-display-context';
import { useOpenFileLink } from '@/components/file-link-context';
import { fileLinkLabel, parseFileLink } from '@/lib/chat/file-links';
import { classifyImageSource } from '@/lib/chat/markdown-image-source';
import { tokenSpans, useCodeTokens } from '@/components/code-tokens';
import {
  languageExtensions,
  languageFromClassName,
  languageLabel,
} from '@/lib/chat/code-languages';
import { copySelectionWithMarkdownTables } from './copy-tables-as-markdown';

/** The slice of a hast node this file walks; hast's own types aren't a direct dependency. */
type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** All text under a node, for a header cell's label. */
function hastText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(hastText).join('');
}

/** The rows of a table, whether or not they sit inside thead/tbody. */
function tableRows(table: HastNode): HastNode[] {
  return (table.children ?? []).flatMap((child) =>
    child.tagName === 'tr' ? [child] : (child.children ?? []).filter((row) => row.tagName === 'tr')
  );
}

/**
 * Rehype plugin: gives every <td> a `data-label` holding its column's header
 * text, so the stylesheet can print it before the value when the table is
 * shown as cards. Cells past the header row's width are left unlabelled.
 */
function rehypeTableLabels() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (node.tagName === 'table') {
        const rows = tableRows(node);
        const headers = (rows[0]?.children ?? [])
          .filter((cell) => cell.tagName === 'th')
          .map((cell) => hastText(cell).trim());
        for (const row of rows) {
          const cells = (row.children ?? []).filter((cell) => cell.tagName === 'td');
          cells.forEach((cell, index) => {
            const label = headers[index];
            if (label) cell.properties = { ...cell.properties, dataLabel: label };
            // One wrapper child, so the card layout's grid sees the whole
            // value as a single item instead of splitting text and inline
            // code into separate grid cells.
            cell.children = [
              {
                type: 'element',
                tagName: 'span',
                properties: { className: ['chat-cell'] },
                children: cell.children ?? [],
              },
            ];
          });
        }
        return;
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
  };
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const lineNumbers = useCodeLineNumbers();
  const text = textOf(children);
  const language = languageOf(children);
  const label = languageLabel(language);
  const svg = looksLikeSvg(text);
  // A fenced block's text ends in the newline before the closing fence:
  // the end of the block, not a blank line to number.
  const code = text.endsWith('\n') ? text.slice(0, -1) : text;
  const extensions = useMemo(() => languageExtensions(language), [language]);
  const drawn = useCodeTokens(code, language, extensions);
  const lines = useMemo(() => code.split('\n'), [code]);
  return (
    <div className={lineNumbers ? 'chat-code line-numbers' : 'chat-code'}>
      <div className="chat-code-head">
        <span className="chat-code-lang">{label ?? ''}</span>
      </div>
      <pre {...drawn.surface}>
        <code>
          {lines.map((line, index) => (
            <span key={index} className="chat-code-line">
              {drawn.lines ? tokenSpans(drawn.lines[index] ?? []) : line}
            </span>
          ))}
        </code>
      </pre>
      <div className="chat-code-foot">
        {svg ? (
          <SvgSaveButtons
            source={text}
            name="image"
            className="chat-code-save"
            buttonClassName="chat-code-copy"
          />
        ) : null}
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="chat-code-copy"
          aria-label={copied ? 'Copied' : 'Copy'}
          title={copied ? 'Copied' : 'Copy'}
        >
          <Icon path={copied ? ICONS.check : ICONS.copy} className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/** The fence's language word, from the `language-…` class on the <code> inside a <pre>. */
function languageOf(node: ReactNode): string | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = languageOf(child);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ className?: string; children?: ReactNode }>(node)) return undefined;
  return languageFromClassName(node.props.className) ?? languageOf(node.props.children);
}

/** The text inside a fenced block's <code>, as the fence held it. */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** Every fenced block (```…```), left untouched by `withHardBreaks`. */
const FENCE = /(```[\s\S]*?```)/;

/** A lone "\n" — not one half of a blank-line paragraph break — as a CommonMark hard break. */
function hardBreakLines(text: string): string {
  return text.replace(/(?<!\n)\n(?!\n)/g, '  \n');
}

function withHardBreaks(text: string): string {
  return text
    .split(FENCE)
    .map((part, index) => (index % 2 === 1 ? part : hardBreakLines(part)))
    .join('');
}

/**
 * Module-level, not inline: a components object rebuilt on every render gives
 * React a new `pre` component type each time, which remounts every code
 * block (and loses its Copy / Save confirmation) whenever the thread re-renders.
 */
/**
 * A Markdown image. One from this origin or inline loads as usual; one from
 * anywhere else is a button until the viewer asks (lib/chat/markdown-image-source.ts:
 * the browser fetches an <img> on render, which is a channel out for
 * whatever a prompt-injected model put in the URL).
 */
function MarkdownImage({ src, alt }: { src?: string | Blob; alt?: string }) {
  const [requested, setRequested] = useState(false);
  const url = typeof src === 'string' ? src : undefined;
  const source = classifyImageSource(url);
  if (source.trusted || requested) {
    return <img src={url} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" />;
  }
  return (
    <span className="chat-image-held">
      <button type="button" onClick={() => setRequested(true)}>
        Load image from {source.host}
      </button>
      {alt ? <span className="chat-image-held-alt"> — {alt}</span> : null}
    </span>
  );
}

/**
 * A link. One whose target is a file in the checkout (lib/chat/file-links.ts:
 * `src/app.ts#L42C7`, the way a code project's replies are told to name a
 * file) is a press that opens the file at that place in the code pane; where
 * no pane is there to open it in, it is the reference as text. Every other
 * link opens elsewhere and never carries a referrer.
 */
function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const openFile = useOpenFileLink();
  const file = parseFileLink(href);
  if (!file) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </a>
    );
  }
  if (!openFile) return <span className="chat-file-ref">{children}</span>;
  return (
    <button
      type="button"
      className="chat-file-link"
      title={`Open ${fileLinkLabel(file)}`}
      data-file-path={file.path}
      data-file-line={file.line ?? undefined}
      onClick={() => openFile(file)}
    >
      {children}
    </button>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} />,
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  table: ({ children }) => (
    <div className="chat-table overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

export default function Markdown({
  text,
  variant,
}: {
  text: string;
  /** 'user' colours links, code and tables for the solid blue prompt bubble instead of the reply's card. */
  variant?: 'user';
}) {
  return (
    <div
      className={variant === 'user' ? 'chat-markdown chat-markdown-user' : 'chat-markdown'}
      onCopy={(event) => {
        copySelectionWithMarkdownTables(event.nativeEvent);
      }}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeTableLabels]}
        skipHtml
        components={MARKDOWN_COMPONENTS}
      >
        {variant === 'user' ? withHardBreaks(text) : text}
      </ReactMarkdown>
    </div>
  );
}
