'use client';

import { ReactNode, useEffect, useState } from 'react';
import { reportFetchFailure } from '@/lib/fetch-json';
import { Badge, Button, Card as UiCard, fieldClass, hintClass, labelClass } from '@renkei/ui';

/**
 * What every connector form shares. The forms (one file each, beside this
 * one) are each a thin skin over their /api/admin/connectors/* route.
 * GET reports presence only — a stored secret comes back as `hasX: true`,
 * never as its value. Once a secret is stored, its field may be left blank
 * on save: the blank field is omitted from the PUT and the server keeps the
 * stored value, so settings-only saves never demand re-entering secrets. A
 * secret is required only when none is stored yet.
 */

export interface FetchState<T> {
  loading: boolean;
  error: string | null;
  data: T | null;
}

export function useConnectorConfig<T>(url: string): [FetchState<T>, () => void] {
  const [state, setState] = useState<FetchState<T>>({ loading: true, error: null, data: null });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(url)
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (cancelled) return;
        if (!r.ok) {
          const message =
            typeof body === 'object' && body !== null && typeof body.error === 'string'
              ? body.error
              : `Request failed (${r.status})`;
          reportFetchFailure('GET', url, r.status, message);
          setState({ loading: false, error: message, data: null });
          return;
        }
        setState({ loading: false, error: null, data: body });
      })
      .catch((error: unknown) => {
        reportFetchFailure('GET', url, 0, 'Could not reach the server', error);
        if (!cancelled)
          setState({ loading: false, error: 'Could not reach the server', data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [url, nonce]);

  return [state, () => setNonce((n) => n + 1)];
}

export async function putJson(url: string, body: unknown): Promise<string | null> {
  try {
    const response = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.ok) return null;
    const data: unknown = await response.json().catch(() => null);
    const record: Record<string, unknown> =
      typeof data === 'object' && data !== null ? { ...data } : {};
    const message =
      typeof record.error === 'string' ? record.error : `Request failed (${response.status})`;
    reportFetchFailure('PUT', url, response.status, message);
    return message;
  } catch (error) {
    reportFetchFailure('PUT', url, 0, 'Could not reach the server', error);
    return 'Could not reach the server';
  }
}

export function Card({
  title,
  status,
  children,
}: {
  title: string;
  status: ReactNode;
  children: ReactNode;
}) {
  return (
    <UiCard title={title} actions={status}>
      {children}
    </UiCard>
  );
}

export function StatusPill({ configured, enabled }: { configured: boolean; enabled: boolean }) {
  if (!configured) return <Badge>Not configured</Badge>;
  return enabled ? <Badge tone="green">Enabled</Badge> : <Badge tone="yellow">Disabled</Badge>;
}

/**
 * The OAuth callback URL, concrete when the deployment's origin is known —
 * admins paste it into a provider console, so an exact address beats a
 * description of one. Abstract phrasing only when the public base URL is
 * not configured yet (and no proxy header revealed the origin).
 */
export function CallbackUrl({ origin }: { origin: string | null }) {
  if (origin) {
    return <code className="font-mono text-xs">{origin}/api/oauth/callback</code>;
  }
  return (
    <>
      this deployment&apos;s origin + <code className="font-mono text-xs">/api/oauth/callback</code>{' '}
      (the public base URL is not configured yet, so the exact address cannot be shown)
    </>
  );
}

export const inputClass = fieldClass();
export { labelClass, hintClass };

export function SaveRow({
  busy,
  notice,
  error,
}: {
  busy: boolean;
  notice: string | null;
  error: string | null;
}) {
  return (
    <div className="mt-4 flex items-center gap-3">
      <Button type="submit" size="lg" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </Button>
      {notice && <span className="text-sm text-green-700 dark:text-green-300">{notice}</span>}
      {error && <span className="text-sm text-red-700 dark:text-red-300">{error}</span>}
    </div>
  );
}
