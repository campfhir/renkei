'use client';

import { useCallback, useEffect, useState } from 'react';
import { buttonClass, fieldClass, menuItemClass } from '@renkei/ui';
import { BackButton } from '@/components/back-link';
import { reportFetchFailure } from '@/lib/fetch-json';
import type { SourceOption } from '../sources.model';

interface Site {
  id: string;
  name: string;
  webUrl: string;
}

/**
 * Find a site, then choose one of its libraries.
 *
 * Two steps because Graph offers no third option: `/sites` requires a search
 * term, so "show me everything I could index" is not a question it answers.
 * The opening list is therefore the sites the user FOLLOWS — usually the
 * handful they actually work in — with search for everything else. An empty
 * follow list is normal rather than an error, so it says so and points at the
 * search box instead of showing a failure.
 */
export default function SitePicker({
  busy,
  onPick,
  onCancel,
}: {
  busy: boolean;
  onPick: (driveId: string, siteId: string) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const [sites, setSites] = useState<Site[] | null>(null);
  const [site, setSite] = useState<Site | null>(null);
  const [libraries, setLibraries] = useState<SourceOption[] | null>(null);
  const [choice, setChoice] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSites = useCallback(async (search: string) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/watches/options?provider=sharepoint` +
          (search ? `&q=${encodeURIComponent(search)}` : '')
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        reportFetchFailure(
          'GET',
          '/api/watches/options',
          response.status,
          data.error ?? 'Could not list sites.'
        );
        setError(data.error ?? 'Could not list sites.');
        return;
      }
      setSites(Array.isArray(data.sites) ? data.sites : []);
    } catch (error) {
      reportFetchFailure('GET', '/api/watches/options', 0, 'Could not reach the server', error);
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, []);

  // The followed-sites list, once, when the picker opens.
  useEffect(() => {
    void loadSites('');
  }, [loadSites]);

  async function chooseSite(chosen: Site) {
    setSite(chosen);
    setLibraries(null);
    setChoice('');
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/watches/options?provider=sharepoint&site=${encodeURIComponent(chosen.id)}`
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        reportFetchFailure(
          'GET',
          '/api/watches/options',
          response.status,
          data.error ?? 'Could not list libraries.'
        );
        setError(data.error ?? 'Could not list libraries.');
        return;
      }
      setLibraries(Array.isArray(data.options) ? data.options : []);
    } catch (error) {
      reportFetchFailure('GET', '/api/watches/options', 0, 'Could not reach the server', error);
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }

  if (site) {
    return (
      <div>
        <div className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-400">
          <BackButton
            label="Sites"
            onClick={() => {
              setSite(null);
              setLibraries(null);
              setError(null);
            }}
          />
          <span className="min-w-0 truncate font-medium">{site.name}</span>
        </div>

        {loading && <p className="mt-2 text-xs text-gray-500">Loading libraries…</p>}
        {error && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{error}</p>}

        {libraries !== null && libraries.length === 0 && !loading && (
          <p className="mt-2 text-xs text-gray-500">That site has no document libraries.</p>
        )}

        {libraries !== null && libraries.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
              className={`${fieldClass('xs', true)} min-w-48`}
            >
              <option value="">Choose a library…</option>
              {libraries.map((library) => (
                <option key={library.key} value={library.key}>
                  {library.label}
                </option>
              ))}
            </select>
            <button
              onClick={() => onPick(choice, site.id)}
              disabled={busy || !choice}
              className="rounded-sm bg-gray-900 px-2 py-1 text-xs text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900"
            >
              Start indexing
            </button>
          </div>
        )}

        <button onClick={onCancel} className="mt-2 block text-xs text-gray-500 hover:underline">
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void loadSites(query.trim());
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search sites by name"
          className={fieldClass('xs', true)}
        />
        <button type="submit" disabled={loading} className={buttonClass('secondary', 'sm')}>
          Search
        </button>
      </form>

      {loading && <p className="mt-2 text-xs text-gray-500">Loading sites…</p>}
      {error && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{error}</p>}

      {sites !== null && sites.length === 0 && !loading && !error && (
        <p className="mt-2 text-xs text-gray-500">
          {query
            ? `No site matched "${query}".`
            : 'You are not following any sites — search for one by name above.'}
        </p>
      )}

      {sites !== null && sites.length > 0 && (
        <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
          {sites.map((entry) => (
            <li key={entry.id}>
              <button
                onClick={() => void chooseSite(entry)}
                className={`${menuItemClass()} w-full truncate text-xs`}
                title={entry.webUrl}
              >
                {entry.name || entry.webUrl}
              </button>
            </li>
          ))}
        </ul>
      )}

      <button onClick={onCancel} className="mt-2 text-xs text-gray-500 hover:underline">
        Cancel
      </button>
    </div>
  );
}
