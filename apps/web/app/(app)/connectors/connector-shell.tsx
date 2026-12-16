'use client';

import {
  Children,
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { IconButton } from '@renkei/ui';
import CoachTarget from '@/components/coach-marks/anchor';
import { CoachMarkContext } from '@/components/coach-marks/context';
import { Icon, ICONS } from '@/components/icons';
import type { CoachAnchor } from '@/lib/coach-marks/anchors';
import { rowShowsDetails } from './connector-row.model';

const ConnectorRowContext = createContext<RowPlace | null>(null);

interface RowPlace {
  id: string;

  alias?: string;
  needsSetup: boolean;
}

/**
 * why: `alias` is a second name for the row, for a link written before the
 * row had its own (a product's link lands on the product's first server).
 */
export function ConnectorRow({
  id,
  alias,
  needsSetup,
  children,
}: {
  id: string;
  alias?: string;
  needsSetup: boolean;
  children: ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-20">
      {alias && <span id={alias} className="block scroll-mt-20" />}
      <ConnectorRowContext.Provider value={{ id, alias, needsSetup }}>
        {children}
      </ConnectorRowContext.Provider>
    </div>
  );
}

/**
 * why: "is this a card or a panel?" is one decision in one place, not a
 * styling ternary copied into every connector. Both Microsoft and Atlassian
 * group several products under one heading, and the products have to look
 * subordinate to it without each component inventing its own idea of
 * subordinate. Nested panels sit on a tinted ground so the grouping is
 * legible at a glance: the suite is the white card, and everything inset
 * belongs to it.
 *
 * invariant: in a row, the card's first child is its heading line and stays;
 * the rest are its details. A card with only one child has nothing to put
 * away and is drawn whole. `summary` shows under the heading only while the
 * details are put away.
 */
export function ConnectorShell({
  nested = false,
  whole = false,
  anchor,
  summary,
  children,
}: {
  nested?: boolean;
  /**
   * invariant: a card that keeps its own disclosure on its heading line, so
   * is never put away.
   */
  whole?: boolean;

  anchor?: CoachAnchor;

  summary?: ReactNode;
  children: ReactNode;
}) {
  const row = useContext(ConnectorRowContext);
  const [heading, ...details] = Children.toArray(children);
  const collapsible = !nested && !whole && row !== null && details.length > 0;

  const className = nested
    ? 'rounded-lg border border-gray-200 bg-gray-50/60 p-3 dark:border-gray-800 dark:bg-gray-900/40'
    : `rounded-lg border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950${collapsible ? '' : ' p-4'}`;
  const content = collapsible ? (
    <RowContent row={row} heading={heading} details={details} summary={summary} />
  ) : (
    children
  );
  if (anchor) {
    return (
      <CoachTarget name={anchor} className={className}>
        {content}
      </CoachTarget>
    );
  }
  return <div className={className}>{content}</div>;
}

function RowContent({
  row,
  heading,
  details,
  summary,
}: {
  row: RowPlace;
  heading: ReactNode;
  details: ReactNode[];
  summary?: ReactNode;
}) {
  const detailsId = useId();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [addressed, setAddressed] = useState(false);
  const touring = useContext(CoachMarkContext)?.active != null;
  const open = rowShowsDetails({ chosen, needsSetup: row.needsSetup, addressed, touring });

  // why: the address is only known in the browser, and a link followed within
  // the app changes it without a new page.
  useEffect(() => {
    const names = [row.id, ...(row.alias ? [row.alias] : [])].map((name) => `#${name}`);
    // why: a key may carry a character the address escapes (a server's `:`).
    const read = () => setAddressed(names.includes(decodeURIComponent(window.location.hash)));
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [row.id, row.alias]);

  function pressHeading(event: MouseEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest('a, button, input, select')) return;
    setChosen(!open);
  }

  return (
    <>
      <div className="flex cursor-pointer items-center gap-2 px-4 py-3" onClick={pressHeading}>
        <div className="min-w-0 flex-1">{heading}</div>
        <IconButton
          label={open ? 'Hide details' : 'Show details'}
          size="sm"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setChosen(!open)}
        >
          <Icon
            path={ICONS.chevron}
            className={`h-4 w-4 motion-safe:transition-transform ${open ? 'rotate-90' : ''}`}
          />
        </IconButton>
      </div>
      {!open && summary ? <div className="-mt-1 px-4 pb-3 text-sm">{summary}</div> : null}
      {open && (
        <div
          id={detailsId}
          className="border-t border-gray-100 px-4 pt-1 pb-4 dark:border-gray-800"
        >
          {details}
        </div>
      )}
    </>
  );
}

/**
 * why: a nested panel steps down a level, smaller and an <h3>, so the
 * document outline matches what the nesting looks like and no product reads
 * as a peer of the suite containing it.
 */
export function ConnectorHeading({
  nested = false,
  children,
}: {
  nested?: boolean;
  children: ReactNode;
}) {
  const className = `flex items-center gap-2 font-semibold${nested ? ' text-sm' : ''}`;
  return nested ? (
    <h3 className={className}>{children}</h3>
  ) : (
    <h2 className={className}>{children}</h2>
  );
}
