'use client';

/**
 * "Copy for debugging" — puts server-rendered debug markdown on the
 * clipboard for pasting into Claude Code or another dev tool. The text
 * arrives fully built from the page (same projection it renders, so
 * redaction carries over); this component only copies it.
 */

import { useState } from 'react';
import { buttonClass } from '@renkei/ui';

export default function CopyDebugButton({
  text,
  label = 'Copy for debugging',
}: {
  text: string;
  /** What the button says; a page for people who are not debugging says "Copy for support". */
  label?: string;
}): React.ReactNode {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // The async clipboard API needs a secure context (http://renkei.local
      // style dev hosts lack one) — the legacy path has no such rule.
      const holder = document.createElement('textarea');
      holder.value = text;
      document.body.appendChild(holder);
      holder.select();
      document.execCommand('copy');
      holder.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button type="button" onClick={copy} className={buttonClass('secondary', 'sm')}>
      {copied ? 'Copied ✓' : label}
    </button>
  );
}
