'use client';

import { useEffect, useState } from 'react';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { clientLogger } from '@/lib/client-logger';
import { buttonClass, cardClass } from '@renkei/ui';

/**
 * why: client-side because the displayed URL must be the origin the browser
 * actually reached, which the server behind a proxy cannot know.
 *
 * why: a band, not a stack. Stacked full-width, a 60-character URL left a
 * metre of empty grey behind it.
 */
export default function McpEndpoint() {
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const endpointAnchor = useCoachAnchor('connectors-endpoint');

  useEffect(() => {
    setUrl(`${window.location.origin}/api/mcp/http`);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      clientLogger.warn('connectors/mcp-endpoint', 'could not copy the endpoint', error);
      // why: clipboard unavailable (http, permissions): the URL is selectable text.
    }
  }

  return (
    <div className={cardClass()} {...endpointAnchor}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
        {/*
          why: the prose is the side that gives. A sentence reads fine over two
          lines; a truncated endpoint is a URL you cannot check before you paste it.
        */}
        <div className="min-w-0 lg:flex-1">
          <h2 className="font-semibold">MCP endpoint</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            Give this URL to Claude or any MCP-capable app. It will walk you through authorizing.
          </p>
        </div>
        {/*
          why: every part of this group stays shrinkable (`min-w-0` here,
          `flex-1 min-w-0` on the code). A nowrap URL has a large max-content
          width, and pinning the code there (`flex-none`) made the group overflow
          the card and carry the Copy button off the right edge, off the page
          entirely at `lg`, where the row first goes horizontal.

          why: the cap stops a long tenant id crushing the prose to one word per
          line; past it the code scrolls, and `shrink-0` keeps the button inside
          the card at every width.
        */}
        <div className="flex min-w-0 items-center gap-2 lg:max-w-[42rem]">
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md bg-gray-100 p-2 font-mono text-xs dark:bg-gray-900">
            {url || '…'}
          </code>
          <button
            onClick={() => void copy()}
            disabled={!url}
            className={`${buttonClass('secondary')} shrink-0`}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  );
}
