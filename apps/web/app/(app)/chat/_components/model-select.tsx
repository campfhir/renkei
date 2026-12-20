'use client';

/**
 * The model picker in the composer row: one button naming the model in
 * use, opening a menu of the org's models with the extended-thinking
 * switch inside it, for models that take one. Switching a model mid-chat
 * is fine — every turn resends the whole conversation anyway — and the
 * menu says as much once there is a history to resend.
 *
 * A model the person is at a token limit for (`limitReached`) is listed
 * but cannot be chosen, with the reason and the reset under its name; when
 * it is the model already in use, the button itself is marked.
 *
 * The button also carries the context ring, and the menu the counts
 * behind it with a way to compact.
 *
 * The menu never outgrows the screen: the roster scrolls inside it under
 * a search box (for a roster long enough to want one), with the thinking
 * switch, the context and the note pinned below.
 *
 * In a narrow composer (a phone, or a chat beside the code pane) the row
 * has no room for the chat's mode switch (Auto, Temporary), so the button
 * names the mode when it is on and the menu is a settings card over the
 * composer: Model, thinking, the mode and the context, with the roster one
 * level in. What it decides is model-select.model.ts; this measures,
 * focuses and draws.
 */

import { useCallback, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { useDismiss } from '@/lib/use-dismiss';
import type { ModelOption } from '@/lib/chat/views';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { modelPickable } from './chat-thread.model';
import { ROW_HEIGHT } from './composer-row';
import ContextMeter, { METER_TONE } from './context-meter';
import { meterView, type MeterView } from './context-meter.model';
import Modal from '@/components/modal';
import { TokenKindBar, TokenKindTrack } from '@/components/token-kind-bar';
import {
  contextKinds,
  contextLines,
  type ContextBreakdown,
} from '@/lib/usage/token-breakdown.model';
import {
  closedModelSelect,
  enterPicks,
  matchingModels,
  modelSelectReducer,
  placeMenu,
  showsSearch,
  type MenuPlacement,
} from './model-select.model';
import { buttonClass, menuClass, menuItemClass } from '@renkei/ui';

/** The chat's mode switch: Auto in a code space, Temporary on a chat not yet begun. */
export interface ChatMode {
  kind: 'auto' | 'temporary';
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}

const MODE_TEXT = {
  auto: {
    name: 'Auto mode',
    short: 'Auto',
    note: 'Tools run without asking, and the chat keeps working until the task is done.',
    tone: 'text-violet-700 dark:text-violet-300',
  },
  temporary: {
    name: 'Temporary chat',
    short: 'Temporary',
    note: 'No memories read or saved, and deleted 24 hours after its last activity.',
    tone: 'text-amber-700 dark:text-amber-300',
  },
} as const;

const ROW =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800';

export function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`relative h-5 w-9 shrink-0 rounded-full ${
        on ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'
      }`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white ${on ? 'left-4.5' : 'left-0.5'}`}
      />
    </span>
  );
}

/**
 * The counts behind the ring and one bar of the model's window: as full
 * as the last request left it, coloured by how the provider counted that
 * request, the rest empty. Pressing the bar opens what the colours are
 * and what the request carried (ContextDetail). Before a request was
 * measured the bar is the ring's own, in one colour, and opens nothing.
 * Compact sits beside it where there is something to compact.
 */
function ContextRows({
  view,
  breakdown,
  onCompact,
  onDetail,
}: {
  view: MeterView;
  breakdown: ContextBreakdown | null;
  onCompact: (() => void) | null;
  onDetail: () => void;
}) {
  return (
    <div className="px-2 py-1.5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <span className="block">Context</span>
          <span className="block text-[11px] text-gray-500">{view.detail}</span>
          {breakdown ? null : (
            <span className="mt-1 block h-1.5 rounded-full bg-gray-200 dark:bg-gray-700">
              <span
                className={`block h-1.5 rounded-full bg-current ${METER_TONE[view.tone]}`}
                style={{ width: `${view.percent}%` }}
              />
            </span>
          )}
        </div>
        {onCompact ? (
          <button
            type="button"
            onClick={onCompact}
            className={`${buttonClass('secondary', 'sm')} shrink-0`}
          >
            Compact
          </button>
        ) : null}
      </div>
      {breakdown ? (
        <button
          type="button"
          onClick={onDetail}
          aria-label="What the last request carried"
          className="mt-2 block w-full rounded-full py-1 hover:opacity-80"
        >
          <TokenKindTrack counts={contextKinds(breakdown)} size="sm" filled={view.percent} />
        </button>
      ) : null}
    </div>
  );
}

/** The dialog the context bar opens: the bar again with what its colours are, and what the last request carried. */
function ContextDetail({
  view,
  breakdown,
  onClose,
}: {
  view: MeterView;
  breakdown: ContextBreakdown;
  onClose: () => void;
}) {
  const lines = contextLines(breakdown);
  return (
    <Modal title="Context" subtitle={view.detail} size="sm" onClose={onClose}>
      <TokenKindBar counts={contextKinds(breakdown)} filled={view.percent} />
      <h3 className="mb-1 mt-4 text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
        What the last request carried
      </h3>
      <dl
        aria-label="What the last request carried"
        className="space-y-1 text-sm text-gray-600 dark:text-gray-300"
      >
        {lines.map((line) => (
          <div key={line.key} className="flex items-baseline justify-between gap-2">
            <dt className="min-w-0">
              {line.label}
              {line.detail ? (
                <span className="block text-xs text-gray-400">{line.detail}</span>
              ) : null}
            </dt>
            <dd className="shrink-0 tabular-nums">
              {line.value}{' '}
              <span className="text-xs text-gray-400">({Math.round(line.share)}%)</span>
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

export default function ModelSelect({
  models,
  value,
  onChange,
  thinking,
  onThinking,
  hasHistory,
  contextTokens = null,
  contextBreakdown = null,
  onCompact = null,
  mode = null,
}: {
  models: ModelOption[];
  value: string | null;
  onChange: (id: string) => void;
  thinking: boolean;
  onThinking: (on: boolean) => void;
  hasHistory: boolean;
  /** Tokens the next request will carry; with the model's window, the ring in the button. */
  contextTokens?: number | null;
  /** What the last measured request carried, listed under the ring's counts. */
  contextBreakdown?: ContextBreakdown | null;
  /** Compacts the conversation, from the menu; absent where there is nothing to compact. */
  onCompact?: (() => void) | null;
  /** The mode switch a narrow composer folds into this menu; the row draws it above 30rem. */
  mode?: ChatMode | null;
}) {
  const [state, dispatch] = useReducer(modelSelectReducer, closedModelSelect);
  const { open, query, activeId, narrow, level } = state;
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const modelAnchor = useCoachAnchor('chat-model');
  const ref = useRef<HTMLDivElement>(null);
  // Shown only in a narrow composer: how the button's press knows which menu to open.
  const narrowRef = useRef<HTMLSpanElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => dispatch({ type: 'dismissed' }), []);
  // The context bar's dialog: opened from the menu, which closes under it.
  const [detail, setDetail] = useState(false);
  const openDetail = () => {
    close();
    setDetail(true);
  };
  useDismiss(open, ref, close);

  // Fit the menu to the screen as it opens, and again when the screen
  // changes under it (a phone turning, its keyboard coming up).
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = ref.current?.getBoundingClientRect();
      if (!button) return;
      const box = narrow
        ? ref.current?.closest('[data-composer-box]')?.getBoundingClientRect()
        : undefined;
      setPlacement(
        placeMenu({
          buttonLeft: button.left,
          buttonTop: button.top,
          viewportWidth: document.documentElement.clientWidth,
          contentTop: ref.current?.closest('main')?.getBoundingClientRect().top ?? 0,
          box: box ? { left: box.left, top: box.top, width: box.width } : undefined,
        })
      );
    };
    place();
    // A pointer that types gets the search box at once; a touch screen
    // would only have its keyboard thrown up over the list.
    if (window.matchMedia('(pointer: fine)').matches) searchRef.current?.focus();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, narrow, level]);

  // The row the keyboard is on stays in view as it moves.
  useLayoutEffect(() => {
    if (!open || !activeId) return;
    listRef.current
      ?.querySelector(`[data-model-id="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeId]);

  const current = models.find((model) => model.id === value) ?? null;
  if (models.length === 0) return null;
  const thinkingOn = thinking && current?.supportsThinking === true;
  const shown = matchingModels(models, query);
  const meter = meterView(contextTokens, current?.contextWindow ?? null);
  const modeText = mode ? MODE_TEXT[mode.kind] : null;
  const compact = onCompact
    ? () => {
        close();
        onCompact();
      }
    : null;
  const pick = (model: ModelOption) => {
    onChange(model.id);
    dispatch({ type: 'picked', supportsThinking: model.supportsThinking });
  };

  return (
    <div ref={ref} className="relative flex min-w-0">
      <span ref={narrowRef} aria-hidden="true" className="hidden @max-[30rem]:block" />
      <button
        type="button"
        onClick={() =>
          dispatch({
            type: 'toggled',
            narrow:
              narrowRef.current !== null && getComputedStyle(narrowRef.current).display !== 'none',
          })
        }
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Model"
        {...modelAnchor}
        className={`flex ${ROW_HEIGHT} max-w-[14rem] min-w-0 items-center gap-1.5 rounded-md border border-gray-300 bg-white px-2 text-xs hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:hover:bg-gray-800`}
      >
        {meter ? <ContextMeter view={meter} /> : null}
        <span className="truncate">{current?.label ?? 'Choose a model'}</span>
        {mode?.on && modeText ? (
          <span className={`hidden shrink-0 font-medium @max-[30rem]:inline ${modeText.tone}`}>
            · {modeText.short}
          </span>
        ) : null}
        {current?.limitReached ? (
          <span
            title={current.limitReached}
            className="shrink-0 rounded-sm bg-red-100 px-1 text-[10px] font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300"
          >
            Limit reached
          </span>
        ) : null}
        {thinkingOn ? (
          <span title="Extended thinking is on" className="flex shrink-0 text-violet-500">
            <Icon path={ICONS.brain} className="h-3.5 w-3.5" />
          </span>
        ) : null}
        <Icon
          path={ICONS.chevron}
          className={`h-3.5 w-3.5 shrink-0 text-gray-400 ${open ? '-rotate-90' : 'rotate-90'}`}
        />
      </button>
      {open && placement && level === 'settings' ? (
        <div
          role="menu"
          aria-label="Chat settings"
          style={{
            left: placement.left,
            width: placement.width,
            maxHeight: placement.maxHeight,
            bottom: `calc(100% + ${placement.lift}px)`,
          }}
          className={`${menuClass()} absolute z-40 flex flex-col overflow-y-auto p-1 text-sm`}
        >
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            onClick={() => dispatch({ type: 'modelsOpened' })}
            className={`${ROW} min-h-11`}
          >
            <span className="flex-1">Model</span>
            <span className="min-w-0 truncate text-gray-500">
              {current?.label ?? 'Choose a model'}
            </span>
            <Icon path={ICONS.chevron} className="h-4 w-4 shrink-0 text-gray-400" />
          </button>
          {current?.supportsThinking ? (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={thinking}
              onClick={() => onThinking(!thinking)}
              className={`${ROW} min-h-11`}
            >
              <span className="flex-1">Extended thinking</span>
              <Switch on={thinking} />
            </button>
          ) : null}
          {mode && modeText ? (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={mode.on}
              disabled={mode.disabled}
              onClick={() => mode.onChange(!mode.on)}
              className={`${ROW} min-h-11`}
            >
              <span className="min-w-0 flex-1">
                <span className="block">{modeText.name}</span>
                <span className="block text-[11px] text-gray-500">{modeText.note}</span>
              </span>
              <Switch on={mode.on} />
            </button>
          ) : null}
          {meter ? (
            <ContextRows
              view={meter}
              breakdown={contextBreakdown}
              onCompact={compact}
              onDetail={openDetail}
            />
          ) : null}
        </div>
      ) : null}
      {open && placement && level === 'models' ? (
        <div
          role="menu"
          aria-label="Model"
          style={{
            left: placement.left,
            width: placement.width,
            maxHeight: placement.maxHeight,
            bottom: `calc(100% + ${placement.lift}px)`,
          }}
          className={`absolute z-40 flex flex-col border bg-white p-1 text-sm shadow-lg dark:border-gray-700 dark:bg-gray-900 ${
            narrow ? 'rounded-xl border-gray-300' : 'rounded-lg border-gray-200'
          }`}
        >
          {narrow ? (
            <button
              type="button"
              onClick={() => dispatch({ type: 'backToSettings' })}
              aria-label="Back to chat settings"
              className="flex min-h-11 shrink-0 items-center gap-1 rounded-md px-1 text-left text-[11px] font-semibold tracking-wide text-gray-500 uppercase hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <Icon path={ICONS.chevron} className="h-4 w-4 rotate-180" />
              Model
            </button>
          ) : (
            <p className="shrink-0 px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-gray-500 uppercase">
              Model
            </p>
          )}
          {showsSearch(models) ? (
            <div className="relative mx-1 mb-1 shrink-0">
              <Icon
                path={ICONS.search}
                className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400"
              />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(event) =>
                  dispatch({ type: 'searched', query: event.target.value, models })
                }
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    dispatch({ type: 'moved', by: event.key === 'ArrowDown' ? 1 : -1, models });
                  } else if (event.key === 'Enter') {
                    event.preventDefault();
                    const picked = enterPicks(state, models);
                    if (picked && modelPickable(picked)) pick(picked);
                  }
                }}
                placeholder="Search models"
                aria-label="Search models"
                autoComplete="off"
                // 16px on a phone: anything smaller makes iOS zoom the page in.
                className="w-full rounded-md border border-gray-300 bg-white py-1.5 pr-2 pl-7 text-base outline-none focus:border-blue-500 sm:text-sm dark:border-gray-700 dark:bg-gray-950"
              />
            </div>
          ) : null}
          <div
            ref={listRef}
            data-testid="model-list"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {shown.map((model) => {
              const selected = model.id === current?.id;
              const pickable = modelPickable(model);
              return (
                <button
                  key={model.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  data-model-id={model.id}
                  disabled={!pickable}
                  onClick={() => pick(model)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${
                    pickable
                      ? 'hover:bg-gray-100 dark:hover:bg-gray-800'
                      : 'cursor-not-allowed text-gray-400 dark:text-gray-600'
                  } ${model.id === activeId ? 'bg-gray-100 dark:bg-gray-800' : ''}`}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center text-blue-600 dark:text-blue-400">
                    {selected ? (
                      <Icon path={ICONS.check} className="h-4 w-4" strokeWidth={2.4} />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{model.label}</span>
                    <span className="block truncate text-[11px] text-gray-500">
                      {model.provider} · {model.model}
                      {model.isDefault ? ' · default' : ''}
                    </span>
                    {model.limitReached ? (
                      <span className="block text-[11px] text-red-600 dark:text-red-400">
                        {model.limitReached}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
            {shown.length === 0 ? (
              <p role="status" className="px-2 py-3 text-center text-xs text-gray-500">
                No model matches “{query.trim()}”.
              </p>
            ) : null}
          </div>
          {!narrow && current?.supportsThinking ? (
            <div className="shrink-0">
              <div className="my-1 border-t border-gray-200 dark:border-gray-800" />
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={thinking}
                onClick={() => onThinking(!thinking)}
                className={`${menuItemClass()} flex w-full items-center gap-2`}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center text-blue-600 dark:text-blue-400">
                  {thinking ? (
                    <Icon path={ICONS.check} className="h-4 w-4" strokeWidth={2.4} />
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block">Extended thinking</span>
                  <span className="block text-[11px] text-gray-500">
                    Lets the model reason before it answers; uses part of the reply budget.
                  </span>
                </span>
              </button>
            </div>
          ) : null}
          {!narrow && meter ? (
            <div className="shrink-0">
              <div className="my-1 border-t border-gray-200 dark:border-gray-800" />
              <ContextRows
                view={meter}
                breakdown={contextBreakdown}
                onCompact={compact}
                onDetail={openDetail}
              />
            </div>
          ) : null}
          {hasHistory ? (
            <p className="shrink-0 border-t border-gray-200 px-2 pt-1.5 pb-1 text-[11px] text-gray-500 dark:border-gray-800">
              Switching resends the whole conversation to the new model.
            </p>
          ) : null}
        </div>
      ) : null}
      {detail && meter && contextBreakdown ? (
        <ContextDetail view={meter} breakdown={contextBreakdown} onClose={() => setDetail(false)} />
      ) : null}
    </div>
  );
}
