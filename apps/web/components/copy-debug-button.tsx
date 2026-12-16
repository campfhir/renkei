'use client';

/**
 * security: the text arrives fully built from the page, the same
 * projection it renders, so redaction carries over. This component only
 * copies it.
 */

import { useState } from 'react';
import { buttonClass } from '@renkei/ui';

export default function CopyDebugButton({
  text,
  label = 'Copy for debugging',
}: {
  text: string;
  /** example: a page for people who are not debugging says "Copy for support". */
  label?: string;
}): React.ReactNode {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // vendor: the async clipboard API needs a secure context, which
      // http://renkei.local style dev hosts lack. The legacy path has no such
      // rule.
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
