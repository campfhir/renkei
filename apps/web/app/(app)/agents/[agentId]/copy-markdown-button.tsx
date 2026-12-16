'use client';

/**
 * why: the menu (bot-actions.tsx) stays open on this press, so the row
 * itself can say "Copied" for a moment.
 */

import { useEffect, useRef, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { MenuItem } from '@renkei/ui';

export default function CopyMarkdownButton({ markdown }: { markdown: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  return (
    <MenuItem
      title="Copy this bot's whole definition — what it watches, its guardrails and instructions — as markdown."
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(markdown);
          setCopied(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 2000);
        } catch {
          // why: clipboard denied (permissions, http): fall back to a download.
          const blob = new Blob([markdown], { type: 'text/markdown' });
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = 'agent.md';
          anchor.click();
          URL.revokeObjectURL(url);
        }
      }}
      className="whitespace-nowrap text-sm"
    >
      <Icon path={copied ? ICONS.check : ICONS.copy} className="h-4 w-4 text-gray-400" />
      {copied ? 'Copied' : 'Copy as Markdown'}
    </MenuItem>
  );
}
