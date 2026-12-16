'use client';

/**
 * why: the text goes into the URL (?q=) debounced, so the filtered view stays
 * linkable and back-button-able and the filtering itself stays in the query
 * seam with its redaction rules.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { fieldClass } from '@renkei/ui';
import { runsSearchHref } from './[agentId]/runs/runs-page.model';

export default function RunsSearch({
  basePath,
  status,
  initialQ,
}: {
  /** example: `/agents/${agentId}/runs`, the runs page path without query. */
  basePath: string;

  status?: string;
  initialQ: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initialQ);
  const searchAnchor = useCoachAnchor('runs-search');

  useEffect(() => {
    // why: nothing to do when the URL already says what the box holds
    // (runsSearchHref): a page load, or text typed back to the search.
    const href = runsSearchHref(basePath, { status, typed: value, inUrl: initialQ });
    if (href === null) return;
    const handle = setTimeout(() => router.replace(href), 300);
    return () => clearTimeout(handle);
  }, [value, status, basePath, initialQ, router]);

  return (
    <input
      type="search"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      placeholder="Search — what started it, an error, or a task id"
      aria-label="Search tasks"
      {...searchAnchor}
      className={`${fieldClass()} sm:max-w-xs`}
    />
  );
}
