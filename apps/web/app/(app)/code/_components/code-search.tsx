'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { codeIndexHref } from './code-index.model';
import { fieldClass } from '@renkei/ui';

export default function CodeSearch({ initialQ }: { initialQ: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initialQ);

  useEffect(() => {
    // why: only a change from what the URL already says writes it. On mount
    // (and on strict mode's second mount) the box and the URL agree, and a
    // replace then would undo a page turned in the meantime.
    const q = value.trim();
    if (q === initialQ) return;
    const handle = setTimeout(() => {
      router.replace(codeIndexHref({ q, page: 1, sharedPage: 1 }));
    }, 300);
    return () => clearTimeout(handle);
  }, [value, initialQ, router]);

  return (
    <input
      type="search"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      placeholder="Search spaces"
      aria-label="Search code spaces"
      className={`${fieldClass()} sm:max-w-xs`}
    />
  );
}
