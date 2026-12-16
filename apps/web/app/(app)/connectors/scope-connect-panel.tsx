'use client';

/**
 * why: six near-identical copies existed before this file: same
 * ceiling/pickable filtering, same seed-from-prior-grant logic, same
 * summary, same authorize link.
 *
 * why: `ReconnectScopePanel` sits inside the server-rendered
 * `<AuthorizedPermissions>` as its `children`, which supplies the
 * disclosure and "connected already" framing. The coach anchor goes on a
 * server-rendered `<CoachTarget>` around the whole block (see
 * connector-shell.tsx on `useCoachAnchor` vs `CoachTarget`).
 *
 * why: Microsoft's card does not use this: its selection is a single union
 * across several product panels feeding one link, not one catalog per card.
 */

import { useReducer } from 'react';
import ScopePicker from '@/components/scope-picker';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import type { CoachAnchor } from '@/lib/coach-marks/anchors';
import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';
import {
  authorizeHref,
  connectBlockedReason,
  initScopeSelection,
  overUrlBudget,
  scopeSelectionReducer,
  selectionSummary,
  type ScopeSelectionContext,
} from './scope-connect-panel.model';
import { buttonClass } from '@renkei/ui';

function useScopeSelection(context: ScopeSelectionContext) {
  const [state, dispatch] = useReducer(scopeSelectionReducer, context, initScopeSelection);
  return {
    state,
    toggleOption: (optionId: string, on: boolean) => dispatch({ type: 'toggled', optionId, on }),
  };
}

interface CatalogProps {
  groups: ScopeGroup[];
  options: ScopeOption[];
  /** invariant: the org's allowed scopes, the most a person can grant. */
  ceiling: string[];
  priorScopes: string[] | null;
  /** invariant: without the `?scopes=` query string. */
  authorizePath: string;
}

export function ConnectScopePanel({
  groups,
  options,
  ceiling,
  priorScopes,
  authorizePath,
  connectLabel,
  scopesAnchor,
  connectAnchor,
  extraPickerNote,
  pickerNote,
  urlBudget,
}: CatalogProps & {
  /** example: "Connect Zoom". */
  connectLabel: string;
  scopesAnchor: CoachAnchor;
  connectAnchor: CoachAnchor;
  /** invariant: appended after the standard "org allows at most" note. */
  extraPickerNote?: React.ReactNode;
  /**
   * why: replaces the standard note outright, for connectors where "have" isn't
   * the right verb (Bitbucket/GitHub fix scopes on the app; unchecking only
   * narrows what Renkei uses).
   */
  pickerNote?: React.ReactNode;
  /** invariant: omitted for connectors that don't hit Atlassian's consent-URL length limit. */
  urlBudget?: { baseChars: number; limit: number; message: React.ReactNode };
}) {
  const context = { options, ceiling, priorScopes };
  const { state, toggleOption } = useScopeSelection(context);
  const authorizeUrl = authorizeHref(authorizePath, state, context);
  const overBudget = overUrlBudget(urlBudget, state, context);
  const blocked = connectBlockedReason(state);

  const detailsAnchor = useCoachAnchor(scopesAnchor);
  const linkAnchor = useCoachAnchor(connectAnchor);

  return (
    <div className="mt-3">
      <details
        {...detailsAnchor}
        className="mb-3 rounded-lg border border-gray-200 p-3 dark:border-gray-800"
      >
        <summary className="cursor-pointer text-sm font-medium">
          {selectionSummary(state, context)}
        </summary>
        <div className="mt-3">
          <ScopePicker
            groups={groups}
            options={options}
            checked={state.selected}
            onToggle={toggleOption}
            available={ceiling}
            audience="user"
          />
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {pickerNote ?? (
              <>
                Your organization allows at most these. Uncheck anything you don&apos;t want Renkei
                to have — you can reconnect later to change it.
                {extraPickerNote}
              </>
            )}
          </p>
          {urlBudget && overBudget && (
            <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
              {urlBudget.message}
            </p>
          )}
        </div>
      </details>
      {blocked ? (
        <>
          <button
            {...linkAnchor}
            type="button"
            disabled
            className={`${buttonClass('primary', 'lg')} inline-block cursor-not-allowed opacity-50`}
          >
            {connectLabel}
          </button>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{blocked}</p>
        </>
      ) : (
        <a
          {...linkAnchor}
          href={authorizeUrl}
          className={`${buttonClass('primary', 'lg')} inline-block`}
        >
          {connectLabel}
        </a>
      )}
    </div>
  );
}

export function ReconnectScopePanel({
  groups,
  options,
  ceiling,
  priorScopes,
  authorizePath,
  approveLabel = 'Approve updated permissions',
}: CatalogProps & { approveLabel?: string }) {
  const context = { options, ceiling, priorScopes };
  const { state, toggleOption } = useScopeSelection(context);
  const authorizeUrl = authorizeHref(authorizePath, state, context);
  const blocked = connectBlockedReason(state);

  return (
    <>
      <ScopePicker
        groups={groups}
        options={options}
        checked={state.selected}
        onToggle={toggleOption}
        available={ceiling}
        audience="user"
      />
      {blocked ? (
        <>
          <button
            type="button"
            disabled
            className="mt-3 inline-block cursor-not-allowed rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium opacity-50 dark:border-gray-700"
          >
            {approveLabel}
          </button>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{blocked}</p>
        </>
      ) : (
        <a href={authorizeUrl} className={`${buttonClass('secondary')} mt-3 inline-block`}>
          {approveLabel}
        </a>
      )}
    </>
  );
}
