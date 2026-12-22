'use client';

/**
 * The two searchable pickers of the voice settings — the language, and
 * the voice — shared by the composer's speaker menu (small) and the
 * Preferences page (full size). Each is one combobox: a button showing
 * the choice, and under it a search box over a grouped list. Languages
 * group their regions ("English" → British, American, Australian…), with
 * the person's own language first; voices group under language and
 * region, the chosen language first, each row with the vendor's word on
 * the voice and a play button to hear it say a sentence in its language.
 * Typing searches all of it at once: a name, a country, "Deutsch", a word
 * like "warm" from a description.
 */

import {
  PureComponent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import type { VoiceInfo } from '@renkei/voice';
import { Icon, ICONS } from '@/components/icons';
import { useDismiss } from '@/lib/use-dismiss';
import {
  groupLocales,
  localeLabel,
  localeMatches,
  regionLabel,
  voiceGroupLabel,
} from '@/lib/voice/catalog';
import {
  comboboxReducer,
  drawnGroups,
  flatItems,
  initialCombobox,
  rowKey,
  selectedIndex,
  shownGroups,
  voiceDisplay,
  voiceRowGroups,
  voiceRowMatches,
  DEFAULT_KEY,
  type Group,
  type VoiceRow,
} from './voice-picker.model';
import { badgeToneClass, fieldClass } from '@renkei/ui';

export type PickerSize = 'sm' | 'md';

interface ComboboxProps<T> {
  /** For the button's label and the list's; also what a screen reader calls it. */
  label: string;
  /** What the button shows: the current choice. */
  display: ReactNode;
  groups: Group<T>[];
  keyOf: (item: T) => string;
  selectedKey: string | null;
  matches: (item: T, query: string) => boolean;
  renderItem: (item: T, active: boolean) => ReactNode;
  /** A control at the row's end that is not the choice — the play button. */
  trailing?: (item: T, active: boolean) => ReactNode;
  onSelect: (item: T) => void;
  placeholder: string;
  size: PickerSize;
  disabled?: boolean;
}

interface OptionProps<T> {
  id: string;
  item: T;
  index: number;
  /** How many rows the list holds, drawn or not, for a screen reader. */
  count: number;
  active: boolean;
  selected: boolean;
  renderItem: (item: T, active: boolean) => ReactNode;
  trailing?: (item: T, active: boolean) => ReactNode;
  onHover: (index: number) => void;
  onChoose: (item: T) => void;
}

/**
 * One row, drawn again only when something of its own changed: the pointer
 * crossing the list redraws the row it left and the row it reached, not
 * every row. A class because React's `memo` would lose the row's type.
 */
class ComboboxOption<T> extends PureComponent<OptionProps<T>> {
  render() {
    const { id, item, index, count, active, selected, renderItem, trailing, onHover, onChoose } =
      this.props;
    return (
      <div
        id={id}
        data-index={index}
        role="option"
        aria-selected={selected}
        aria-posinset={index + 1}
        aria-setsize={count}
        onMouseEnter={() => onHover(index)}
        className={`flex items-center gap-1 rounded-sm ${
          active ? 'bg-blue-600 text-white' : 'text-gray-800 dark:text-gray-200'
        }`}
      >
        {/* mousedown, not click: the search box keeps focus. Stopped
            immediately, not just prevented from bubbling further: an
            ancestor menu's own dismiss-on-outside-click listener sits on
            the same document node React's does (see the Escape handling
            below), so a plain stopPropagation still lets it run and close
            the menu this picker lives in. */}
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(event) => {
            event.preventDefault();
            event.nativeEvent.stopImmediatePropagation();
            onChoose(item);
          }}
          className="min-w-0 flex-1 px-2 py-1.5 text-left"
        >
          {renderItem(item, active)}
        </button>
        {selected ? (
          <Icon
            path={ICONS.check}
            className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-blue-600 dark:text-blue-400'}`}
            strokeWidth={2.4}
          />
        ) : null}
        {trailing ? trailing(item, active) : null}
      </div>
    );
  }
}

/** How near the end of the rows drawn a scroll draws more, in pixels. */
const NEAR_END_PX = 600;

function Combobox<T>({
  label,
  display,
  groups,
  keyOf,
  selectedKey,
  matches,
  renderItem,
  trailing,
  onSelect,
  placeholder,
  size,
  disabled,
}: ComboboxProps<T>) {
  const [{ open, query, active, drawn }, dispatch] = useReducer(comboboxReducer, initialCombobox);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const close = useCallback(() => dispatch({ type: 'close' }), []);
  useDismiss(open, ref, close);

  // Nothing is searched or laid out for a list that is not open.
  const shown = useMemo(
    () => (open ? shownGroups(groups, matches, query) : []),
    [open, groups, matches, query]
  );
  const flat = useMemo(() => flatItems(shown), [shown]);
  const visible = useMemo(() => drawnGroups(shown, drawn), [shown, drawn]);

  // Opening: the search box takes the keyboard, and the choice is the
  // active row, so Enter keeps it and the list is scrolled to it.
  const openList = () =>
    dispatch({ type: 'open', selectedIndex: selectedIndex(groups, keyOf, selectedKey) });
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const choose = useCallback(
    (item: T) => {
      onSelect(item);
      close();
    },
    [onSelect, close]
  );
  const hover = useCallback((index: number) => dispatch({ type: 'hover', index }), []);

  const small = size === 'sm';
  const optionId = (index: number) => `${listId}-${index}`;
  let index = -1;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={(event) => {
          if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) {
            event.preventDefault();
            openList();
          }
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-md border border-gray-300 bg-white text-left disabled:opacity-50 dark:border-gray-700 dark:bg-gray-900 ${
          small ? 'mt-0.5 px-2 py-1 text-sm' : 'mt-1 px-3 py-2 text-sm'
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{display}</span>
        <Icon path={ICONS.chevron} className="h-4 w-4 shrink-0 text-gray-400" />
      </button>
      {open ? (
        <div
          className={`absolute left-0 z-50 mt-1 w-full rounded-md border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900 ${
            small ? 'min-w-72' : 'min-w-80'
          }`}
        >
          <div className="border-b border-gray-100 p-1.5 dark:border-gray-800">
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => dispatch({ type: 'search', query: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  dispatch({
                    type: 'move',
                    by: event.key === 'ArrowDown' ? 1 : -1,
                    count: flat.length,
                  });
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  const item = flat[active];
                  if (item !== undefined) choose(item);
                } else if (event.key === 'Escape') {
                  // Only the picker closes; the menu around it stays open.
                  // Its dismiss listener sits on document, the same node
                  // React's own do under the app router, so only an
                  // immediate stop keeps the key from reaching it.
                  event.preventDefault();
                  event.nativeEvent.stopImmediatePropagation();
                  close();
                }
              }}
              role="searchbox"
              aria-label={`Search ${label.toLowerCase()}`}
              aria-controls={listId}
              aria-activedescendant={flat.length > 0 ? optionId(active) : undefined}
              placeholder={placeholder}
              className={`${fieldClass('sm')} focus:ring-1 focus:ring-blue-500 focus:outline-none`}
            />
          </div>
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={label}
            onScroll={(event) => {
              const list = event.currentTarget;
              const below = list.scrollHeight - list.scrollTop - list.clientHeight;
              if (below < NEAR_END_PX && drawn < flat.length) dispatch({ type: 'near-end' });
            }}
            className={`overflow-y-auto p-1 ${small ? 'max-h-64' : 'max-h-80'}`}
          >
            {flat.length === 0 ? (
              <div className="px-2 py-1.5 text-xs text-gray-500 dark:text-gray-400">
                Nothing matches “{query}”.
              </div>
            ) : (
              visible.map((group) => (
                <div key={group.key} role="group" aria-label={group.label}>
                  <div
                    role="presentation"
                    className="px-2 pt-1.5 pb-0.5 text-[0.65rem] font-semibold tracking-wide text-gray-400 uppercase"
                  >
                    {group.label}
                  </div>
                  {group.items.map((item) => {
                    index += 1;
                    const key = keyOf(item);
                    return (
                      <ComboboxOption
                        key={key}
                        id={optionId(index)}
                        item={item}
                        index={index}
                        count={flat.length}
                        active={index === active}
                        selected={key === selectedKey}
                        renderItem={renderItem}
                        trailing={trailing}
                        onHover={hover}
                        onChoose={choose}
                      />
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function LanguagePicker({
  locales,
  value,
  defaultLocale,
  onChange,
  size,
  disabled,
}: {
  /** Every locale on offer — the voices' and the defaults. */
  locales: string[];
  /** The chosen locale, resolved (never null). */
  value: string;
  defaultLocale: string;
  onChange: (locale: string) => void;
  size: PickerSize;
  disabled?: boolean;
}) {
  const groups = useMemo(
    () =>
      groupLocales(locales, value).map((group) => ({
        key: group.language,
        label: group.label,
        items: group.locales,
      })),
    [locales, value]
  );
  return (
    <Combobox<string>
      label="Language"
      display={
        <>
          {voiceGroupLabel(value)}
          {value === defaultLocale ? <span className="text-gray-500"> · default</span> : null}
        </>
      }
      groups={groups}
      keyOf={(locale) => locale}
      selectedKey={value}
      matches={localeMatches}
      renderItem={(locale, active) => (
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate">
            {regionLabel(locale) ?? localeLabel(locale)}
          </span>
          <span
            className={`text-xs ${active ? 'text-blue-100' : 'text-gray-500 dark:text-gray-400'}`}
          >
            {locale}
            {locale === defaultLocale ? ' · default' : ''}
          </span>
        </span>
      )}
      onSelect={onChange}
      placeholder="Search languages and countries…"
      size={size}
      disabled={disabled}
    />
  );
}

export function VoicePicker({
  voices,
  value,
  defaultVoice,
  locale,
  onChange,
  previewing,
  onPreview,
  size,
  disabled,
}: {
  voices: VoiceInfo[];
  /** The chosen voice id; null is the org's default. */
  value: string | null;
  defaultVoice: string;
  /** The chosen language: its voices lead the list. */
  locale: string;
  onChange: (voice: VoiceInfo | null) => void;
  /** The voice being played right now, if any; its play button shows Stop. */
  previewing: string | null;
  /** Play (or stop) a voice's sample sentence. */
  onPreview: (voice: VoiceInfo) => void;
  size: PickerSize;
  disabled?: boolean;
}) {
  const groups = useMemo<Group<VoiceRow>[]>(
    () => voiceRowGroups(voices, locale, defaultVoice),
    [voices, locale, defaultVoice]
  );
  const shows = voiceDisplay({ voices, value, defaultVoice, locale });
  const small = size === 'sm';
  const describe = (voice: VoiceInfo, active: boolean, showLocale: boolean) => (
    <span className="block">
      <span className="flex items-baseline gap-1.5">
        <span className="min-w-0 truncate font-medium">{voice.name}</span>
        {voice.gender ? (
          <span
            className={`text-xs ${active ? 'text-blue-100' : 'text-gray-500 dark:text-gray-400'}`}
          >
            {voice.gender}
          </span>
        ) : null}
        {voice.multilingual ? (
          <span
            className={`rounded-sm px-1 text-[0.65rem] ${
              active ? 'bg-blue-500 text-white' : badgeToneClass('purple')
            }`}
          >
            multilingual
          </span>
        ) : null}
        {showLocale ? (
          <span
            className={`text-xs ${active ? 'text-blue-100' : 'text-gray-500 dark:text-gray-400'}`}
          >
            {voice.locale}
          </span>
        ) : null}
      </span>
      {voice.description ? (
        <span
          className={`block truncate text-xs ${active ? 'text-blue-100' : 'text-gray-500 dark:text-gray-400'}`}
        >
          {voice.description}
        </span>
      ) : null}
    </span>
  );

  return (
    <Combobox<VoiceRow>
      label="Voice"
      display={
        shows.kind === 'default' ? (
          <>
            {shows.text}
            {shows.missing !== null ? (
              <span className="text-gray-500"> · {shows.missing} is not offered any more</span>
            ) : null}
          </>
        ) : (
          <>
            {shows.name}
            {shows.gender ? <span className="text-gray-500"> · {shows.gender}</span> : null}
            {shows.locale ? <span className="text-gray-500"> · {shows.locale}</span> : null}
          </>
        )
      }
      groups={groups}
      keyOf={rowKey}
      selectedKey={value ?? DEFAULT_KEY}
      matches={voiceRowMatches}
      renderItem={(row, active) =>
        row.kind === 'default' ? (
          <span className="block">
            <span className="block font-medium">
              Default{row.voice ? ` · ${row.voice.name}` : ''}
            </span>
            <span
              className={`block truncate text-xs ${active ? 'text-blue-100' : 'text-gray-500 dark:text-gray-400'}`}
            >
              {row.voice
                ? (row.voice.description ??
                  `${row.voice.locale}${row.voice.multilingual ? ' · multilingual' : ''}`)
                : defaultVoice}
            </span>
          </span>
        ) : (
          describe(row.voice, active, false)
        )
      }
      trailing={(row, active) => {
        const voice = row.voice;
        if (!voice) return null;
        const playing = previewing === voice.id;
        return (
          <button
            type="button"
            tabIndex={-1}
            aria-label={playing ? `Stop ${voice.name}` : `Hear ${voice.name}`}
            title={playing ? 'Stop' : 'Hear a sample'}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              onPreview(voice);
            }}
            className={`mr-1 flex shrink-0 items-center justify-center rounded-full p-1 ${
              active
                ? 'text-white hover:bg-blue-500'
                : 'text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800'
            } ${small ? '' : 'p-1.5'}`}
          >
            <Icon path={playing ? ICONS.stop : ICONS.play} className="h-4 w-4" />
          </button>
        );
      }}
      onSelect={(row) => onChange(row.kind === 'default' ? null : row.voice)}
      placeholder="Search voices, languages, countries, or a word like “warm”…"
      size={size}
      disabled={disabled}
    />
  );
}
