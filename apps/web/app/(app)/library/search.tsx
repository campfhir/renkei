'use client';

/**
 * The Library's search: a box, the kinds and dates to narrow by, and the
 * results as a list of documents, best match first. A press on one opens
 * the whole document in a dialog. Under them, what the person's connected
 * tools found that the index does not hold, each a link to it there. What
 * the page says of an answer is search.model.ts; this makes the calls and
 * draws.
 */

import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Badge,
  Button,
  MenuItem,
  Notice,
  badgeClass,
  buttonClass,
  cardClass,
  cx,
  fieldClass,
  menuClass,
  useMenu,
} from '@renkei/ui';
import StructuredContent from './structured-content';
import { searchMyKnowledge } from './actions';
import {
  DATE_PRESETS,
  K_OPTIONS,
  canSearch,
  emptyText,
  highlightTerms,
  indexAsked,
  initialSearch,
  kindTabs,
  moreTab,
  type KindTab,
  liveAnswersOf,
  liveRequestOf,
  liveSections,
  markedParts,
  openDocument,
  requestOf,
  resultRows,
  searchReducer,
  summaryOf,
  weakHidden,
  type DocumentDetail,
  type LiveRow,
  type ResultRow,
  type TextPart,
  unindexedAnswer,
} from './search.model';
import type { LiveSourceAnswer } from '@/lib/library/live-search';
import Modal from '@/components/modal';
import { signInUrl } from '@/lib/sign-in-url';
import { LoadingLine } from '@/components/skeleton';
import { Icon, ICONS } from '@/components/icons';
import { useDismiss } from '@/lib/use-dismiss';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import ExternalLink from '@/components/external-link';
import { chatClient } from '@/lib/chat/client';
import { clientLogger } from '@/lib/client-logger';

/**
 * The words asked of the person's connected tools. Whatever goes wrong
 * here is an answer with nothing in it: the index's results stand alone.
 */
async function askTools(
  query: string,
  tools: readonly string[],
  after: string | undefined
): Promise<LiveSourceAnswer[]> {
  const params = new URLSearchParams({ q: query, sources: tools.join(',') });
  if (after) params.set('after', after);
  try {
    const response = await fetch(`/api/library/live?${params.toString()}`);
    const body: unknown = response.ok ? await response.json() : null;
    return liveAnswersOf(body);
  } catch {
    return [];
  }
}

/** A document's date as its reader writes dates: "12 Nov 2026". */
function shortDate(raw: string): string {
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime())
    ? raw
    : parsed.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A text with the query's words marked. */
function Marked({ parts }: { parts: TextPart[] }): React.ReactNode {
  return parts.map((part, index) =>
    part.hit ? (
      <mark key={index} className="rounded-sm bg-yellow-200 px-0.5 dark:bg-yellow-500/40">
        {part.text}
      </mark>
    ) : (
      <React.Fragment key={index}>{part.text}</React.Fragment>
    )
  );
}

/**
 * The query-syntax help, as an (i) button rather than a permanent paragraph
 * under the search bar: that prose is long, most searches never need it,
 * and on a phone it used to push the actual results below the fold.
 *
 * Two ways in on purpose: a real mouse can just hover (`group-hover`, pure
 * CSS, no state) the way a desktop tooltip is expected to behave; a touch
 * screen has no hover, so tapping toggles `open` and pins the panel.
 */
function QueryHelpButton() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));

  return (
    <div ref={ref} className="group relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label="Search syntax help"
        title="How to search"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-gray-300 text-gray-500 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-900"
      >
        <Icon path={ICONS.info} className="h-4 w-4" />
      </button>
      <div
        // Anchored to the button's RIGHT edge, extending leftward: the button
        // sits mid-row, so a panel opening rightward from it would run off a
        // narrow phone screen.
        className={`absolute right-0 z-40 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-md border border-gray-200 bg-white p-3 text-xs text-gray-600 shadow-lg dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400 ${
          open ? 'block' : 'hidden group-hover:block'
        }`}
      >
        <p>
          Words search meaning; <code>key:value</code> narrows by detail. Try{' '}
          <code>reporter:&quot;Evan Jeing&quot;</code>, <code>ticket:ENG-787</code>,{' '}
          <code>from:evan</code>, <code>space:Engineering</code>. Combine filters with{' '}
          <code>&amp;&amp;</code>, <code>||</code> and parentheses, as in{' '}
          <code>(space:Eng || space:Ops) &amp;&amp; reporter:Evan</code>, and put words alongside
          them: <code>printers not working ticket:ENG-787</code>.
        </p>
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy text'}
    </Button>
  );
}

/** One document in the list: the whole row is the press that opens it. */
function ResultLine({ row, onOpen }: { row: ResultRow; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        data-testid="search-result"
        aria-haspopup="dialog"
        onClick={onOpen}
        className={cx(
          'flex w-full flex-col gap-1 border-l-2 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-900',
          row.open
            ? 'border-gray-900 bg-gray-50 dark:border-gray-100 dark:bg-gray-900'
            : 'border-transparent'
        )}
      >
        <span className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span className={badgeClass(row.tone)}>{row.source}</span>
          {row.where && <span className="min-w-0 break-words">{row.where}</span>}
          {row.date && <span className="ml-auto shrink-0">{shortDate(row.date)}</span>}
        </span>
        <span className="break-words font-medium">{row.title}</span>
        <span className="break-words text-sm text-gray-700 dark:text-gray-300">
          <Marked parts={row.excerpt} />
        </span>
        <span className="text-xs text-gray-500 dark:text-gray-400">{row.match}</span>
      </button>
    </li>
  );
}

/** One thing a tool found: the row is a link to it there. */
function LiveLine({ row }: { row: LiveRow }) {
  const body = (
    <>
      <span className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
        <span className={badgeClass(row.tone)}>{row.source}</span>
        {row.where && <span className="min-w-0 break-words">{row.where}</span>}
        {row.date && <span className="ml-auto shrink-0">{shortDate(row.date)}</span>}
      </span>
      <span className="break-words font-medium">{row.title}</span>
      {row.snippet.length > 0 && (
        <span className="break-words text-sm text-gray-700 dark:text-gray-300">
          <Marked parts={row.snippet} />
        </span>
      )}
    </>
  );
  const className = 'flex w-full flex-col gap-1 px-4 py-3 text-left';
  return (
    <li data-testid="live-result">
      {row.href ? (
        <ExternalLink
          href={row.href}
          className={cx(className, 'hover:bg-gray-50 dark:hover:bg-gray-900')}
        >
          {body}
        </ExternalLink>
      ) : (
        <span className={className}>{body}</span>
      )}
    </li>
  );
}

/** The whole document, over the list. */
function DocumentDialog({
  document,
  terms,
  asking,
  askError,
  onAsk,
  onClose,
}: {
  document: DocumentDetail;
  terms: string[];
  asking: boolean;
  askError: string | null;
  onAsk: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={document.title}
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={document.tone}>{document.source}</Badge>
          {document.where && <span>{document.where}</span>}
        </span>
      }
      size="lg"
      onClose={onClose}
    >
      <div className="flex flex-wrap items-center gap-2">
        {document.link && (
          <ExternalLink href={document.link.href} className={buttonClass('primary', 'sm')}>
            {document.link.label}
          </ExternalLink>
        )}
        <CopyButton text={document.text} />
        <Button variant="secondary" size="sm" disabled={asking} onClick={onAsk}>
          Ask about this
        </Button>
      </div>
      {askError && (
        <Notice tone="error" className="mt-3">
          {askError}
        </Notice>
      )}

      <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {document.fields.map((row) => (
          <React.Fragment key={row.label}>
            <dt className="text-gray-500 dark:text-gray-400">{row.label}</dt>
            <dd className="min-w-0 break-words text-gray-700 dark:text-gray-300">{row.value}</dd>
          </React.Fragment>
        ))}
      </dl>

      <div className="mt-4 space-y-4">
        {document.sections.map((section) => (
          <section
            key={section.key}
            className="border-t border-gray-200 pt-3 first:border-t-0 first:pt-0 dark:border-gray-800"
          >
            <StructuredContent
              text={section.text}
              title={document.title}
              renderText={(value) => <Marked parts={markedParts(value, terms)} />}
            />
          </section>
        ))}
      </div>

      <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">{document.foot}</p>
    </Modal>
  );
}

/** A select that reads as text on the summary line: no box, the page's own grey. */
const QUIET_SELECT =
  'shrink-0 cursor-pointer rounded-sm bg-transparent [field-sizing:content] py-0.5 text-sm text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100';

const TAB = '-mb-px border-b-2 pb-2 text-sm whitespace-nowrap';
const TAB_ON =
  'border-blue-600 font-semibold text-blue-700 dark:border-blue-400 dark:text-blue-300';
const TAB_OFF =
  'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100';

function TabCount({ count }: { count: number | null }) {
  // A count is said only when there is something to count.
  if (!count) return null;
  return <span className="ml-1.5 font-normal text-gray-500 dark:text-gray-400">{count}</span>;
}

/**
 * The kinds as one line of tabs that never wraps: All and the kinds
 * searched most in the row, the rest under More. On a phone the `wide`
 * tabs go under More too, each drawn in both places and shown in one.
 */
function KindTabs({
  tabs,
  onChoose,
  anchor,
  children,
}: {
  tabs: KindTab[];
  /** What sits at the row's other end: the date range and how many to show. */
  children: React.ReactNode;
  onChoose: (kind: string | null) => void;
  anchor: ReturnType<typeof useCoachAnchor>;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useMenu(open, root, close);
  const more = moreTab(tabs);

  return (
    <div className="flex items-baseline gap-3 border-b border-gray-200 sm:gap-5 dark:border-gray-800">
      <div
        role="group"
        aria-label="Kinds"
        className="flex min-w-0 flex-1 gap-3 sm:gap-5"
        {...anchor}
      >
        {tabs
          .filter((tab) => tab.place !== 'more')
          .map((tab) => (
            <button
              key={tab.id ?? 'all'}
              type="button"
              aria-pressed={tab.chosen}
              onClick={() => onChoose(tab.id)}
              className={cx(
                TAB,
                'shrink-0',
                tab.chosen ? TAB_ON : TAB_OFF,
                tab.place === 'wide' && 'hidden sm:block'
              )}
            >
              {tab.label}
              <TabCount count={tab.count} />
            </button>
          ))}
        {/* The one tab that gives way: a long kind's name is cut short before the row would wrap. */}
        <div ref={root} className="relative flex min-w-0">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((was) => !was)}
            className={cx(
              TAB,
              'inline-flex min-w-0 items-center gap-1',
              more.chosen ? TAB_ON : TAB_OFF,
              more.phoneChosen && !more.chosen && PHONE_TAB_ON
            )}
          >
            {more.label === more.phoneLabel ? (
              <span className="min-w-0 truncate">{more.label}</span>
            ) : (
              <>
                <span className="min-w-0 truncate sm:hidden">{more.phoneLabel}</span>
                <span className="hidden sm:inline">{more.label}</span>
              </>
            )}
            <Icon path={ICONS.chevronDown} className="h-3.5 w-3.5 shrink-0" />
          </button>
          {open && (
            <div
              role="menu"
              aria-label="More kinds"
              className={`${menuClass()} absolute top-full right-0 z-20 mt-1 flex w-max min-w-40 flex-col p-1`}
            >
              {tabs
                .filter((tab) => tab.place !== 'row')
                .map((tab) => (
                  <MenuItem
                    key={tab.id}
                    onClick={() => {
                      close();
                      onChoose(tab.id);
                    }}
                    className={cx(
                      'justify-between text-sm whitespace-nowrap',
                      tab.chosen && 'font-semibold text-blue-700 dark:text-blue-300',
                      tab.place === 'wide' && 'sm:hidden'
                    )}
                  >
                    {tab.label}
                    <TabCount count={tab.count} />
                  </MenuItem>
                ))}
            </div>
          )}
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-baseline gap-3 pb-2">{children}</div>
    </div>
  );
}

/** More reads as chosen on a phone only: the chosen kind has a tab of its own where there is room. */
const PHONE_TAB_ON =
  'max-sm:border-blue-600 max-sm:font-semibold max-sm:text-blue-700 dark:max-sm:border-blue-400 dark:max-sm:text-blue-300';

export default function LibrarySearch() {
  const [state, dispatch] = useReducer(searchReducer, initialSearch);
  const [asking, setAsking] = useState(false);
  const router = useRouter();
  const { query, kinds, date, k } = state;
  // What the filters' own search asks again: the answer on the page, as it was asked.
  const latest = useRef(state);
  latest.current = state;

  /**
   * An empty query is a valid request, not a no-op: the server answers it
   * with the newest indexed items, so the filters double as a browser.
   */
  const run = useCallback(
    async (currentQuery: string, withWeak = false) => {
      const request = requestOf({ kinds, date, k, weak: withWeak }, currentQuery, Date.now());
      const tools = liveRequestOf({ kinds }, currentQuery);
      dispatch({ type: 'sent', query: currentQuery, live: tools.length > 0 });
      // The tools are asked beside the index and land when they land: the
      // index's answer is not kept waiting on them.
      if (tools.length > 0) {
        void askTools(currentQuery, tools, request.filters.after).then((answers) =>
          dispatch({ type: 'liveAnswered', query: currentQuery, answers })
        );
      }
      // Mail and events alone: the index holds neither and is not asked.
      const result = indexAsked({ kinds })
        ? await searchMyKnowledge(request.query, request.k, request.filters)
        : unindexedAnswer(currentQuery);
      if (result.signedOut) {
        window.location.href = signInUrl(window.location.pathname);
        return;
      }
      if (result.error) {
        clientLogger.warn('library', 'library search failed', result.error, {
          kinds: kinds.join(','),
        });
      }
      dispatch({ type: 'answered', query: currentQuery, result });
    },
    [kinds, date, k]
  );

  // Land on content rather than an empty box, and answer again whenever a
  // filter changes: with no words that browses the newest ("show me the
  // newest from Jira"), with words it is the search on the page, narrowed.
  // Words being typed search only when Search is pressed.
  const browsing = query.trim() === '';
  useEffect(() => {
    if (browsing) void run('');
    else if (latest.current.answered) void run(latest.current.answered, latest.current.weak);
  }, [run, browsing]);

  /** A new chat with a question about the document in its message box, not sent. */
  async function ask(document: DocumentDetail) {
    setAsking(true);
    const created = await chatClient.createChat({});
    const chatId = created.data?.chatId;
    const saved = chatId ? await chatClient.saveDraft(chatId, document.question) : null;
    setAsking(false);
    if (!chatId || saved?.error) {
      dispatch({
        type: 'askFailed',
        error: created.error ?? saved?.error ?? 'Could not open a chat.',
      });
      return;
    }
    router.push(`/chat/${chatId}`);
  }

  const rows = resultRows(state);
  const summary = summaryOf(state);
  const empty = emptyText(state);
  const hidden = weakHidden(state);
  const opened = openDocument(state);
  const live = liveSections(state);
  const searchAnchor = useCoachAnchor('knowledge-search');
  const sourcesAnchor = useCoachAnchor('knowledge-sources');

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSearch(state)) void run(query);
        }}
        className="mb-4 space-y-2"
      >
        <div className="flex gap-2" {...searchAnchor}>
          <input
            value={query}
            onChange={(event) => dispatch({ type: 'queryChanged', query: event.target.value })}
            aria-label="Search your library"
            placeholder="Search, or filter with reporter:… from:… space:…"
            className={`${fieldClass('md', true)} min-w-0 flex-1`}
          />
          <QueryHelpButton />
          <Button type="submit" disabled={!canSearch(state)}>
            {state.busy && !browsing ? 'Searching…' : 'Search'}
          </Button>
        </div>

        <KindTabs
          tabs={kindTabs(state)}
          onChoose={(kind) => dispatch({ type: 'kindChosen', kind })}
          anchor={sourcesAnchor}
        >
          <select
            aria-label="Date"
            value={date}
            onChange={(event) => dispatch({ type: 'dateChanged', date: event.target.value })}
            className={QUIET_SELECT}
          >
            {DATE_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
          <select
            aria-label="How many results"
            value={k}
            onChange={(event) => dispatch({ type: 'kChanged', k: Number(event.target.value) })}
            className={`${QUIET_SELECT} hidden sm:block`}
          >
            {K_OPTIONS.map((option) => (
              <option key={option} value={option}>
                Show {option}
              </option>
            ))}
          </select>
        </KindTabs>
      </form>

      {state.result === null && state.busy && <LoadingLine label="Searching…" />}

      {state.result?.error && <Notice tone="error">{state.result.error}</Notice>}

      {summary && <p className="mb-2 text-sm text-gray-600 dark:text-gray-400">{summary}</p>}
      {empty && <p className="text-sm text-gray-600 dark:text-gray-400">{empty}</p>}
      {rows.length > 0 && (
        <ul
          className={cx(
            cardClass('none'),
            'divide-y divide-gray-200 overflow-hidden dark:divide-gray-800'
          )}
        >
          {rows.map((row) => (
            <ResultLine
              key={row.key}
              row={row}
              onOpen={() => dispatch({ type: 'opened', key: row.key })}
            />
          ))}
        </ul>
      )}
      {hidden && (
        <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
          {hidden}{' '}
          <button
            type="button"
            disabled={state.busy}
            onClick={() => {
              // Of the words that were answered, which the box may no longer hold.
              dispatch({ type: 'weakAsked' });
              void run(state.answered, true);
            }}
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            Show them
          </button>
        </p>
      )}

      {state.liveBusy && state.result !== null && (
        <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">Asking your tools…</p>
      )}
      {live.length > 0 && (
        <section aria-label="Live results" className="mt-6">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            From your tools <Badge tone="blue">Live</Badge>
          </h2>
          {live
            .filter((section) => section.problem)
            .map((section) => (
              <Notice key={section.id} tone="warning" className="mb-2">
                {section.problem}
              </Notice>
            ))}
          {live.some((section) => section.rows.length > 0) && (
            <ul
              className={cx(
                cardClass('none'),
                'divide-y divide-gray-200 overflow-hidden dark:divide-gray-800'
              )}
            >
              {live.flatMap((section) =>
                section.rows.map((row) => <LiveLine key={row.key} row={row} />)
              )}
            </ul>
          )}
        </section>
      )}

      {opened && (
        <DocumentDialog
          document={opened}
          terms={highlightTerms(state.answered)}
          asking={asking}
          askError={state.askError}
          onAsk={() => void ask(opened)}
          onClose={() => dispatch({ type: 'closed' })}
        />
      )}
    </div>
  );
}
