'use client';

/**
 * why: the Bitbucket Pipelines panel (pipelines-page.tsx), the GitHub Actions
 * panel (actions-page.tsx), the pipeline builder and the variables editor draw
 * these alike, so a person who learned one has learned the others and a change
 * to a card lands in all of them.
 */

import type { ReactNode } from 'react';
import ExternalLink from '@/components/external-link';
import Pill from '@/app/(app)/code/_components/pill';
import { runStatePill } from './pipelines-page.model';
import { buttonClass, fieldClass } from '@renkei/ui';

export const cardClass = 'rounded-lg border border-gray-200 p-4 dark:border-gray-800';
export const inputClass = fieldClass('sm');
export const linkButtonClass =
  'text-xs font-medium whitespace-nowrap text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400';
export const secondaryButtonClass = buttonClass('secondary');
export const primaryButtonClass = buttonClass();

export function RunStatePill({ state }: { state: string }) {
  const { tone, label } = runStatePill(state);
  return <Pill tone={tone}>{label}</Pill>;
}

/** invariant: null, when the switch could not be read, draws nothing. */
export function StatusPill({ enabled }: { enabled: boolean | null }) {
  if (enabled === null) return null;
  return enabled ? <Pill tone="green">On</Pill> : <Pill tone="gray">Off</Pill>;
}

export function HostLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return null;
  return (
    <ExternalLink href={href} className="underline">
      {children}
    </ExternalLink>
  );
}
