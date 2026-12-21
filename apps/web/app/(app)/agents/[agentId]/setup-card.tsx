/**
 * "To finish setting up" under a new bot's summary: what still stands
 * between it and its first task, each line with the press that deals
 * with it. Which lines there are, and when the card is gone, is
 * setup.model.ts.
 */

import Link from 'next/link';
import { buttonClass, noticeClass } from '@renkei/ui';
import type { SetupStep } from './setup.model';

export default function SetupCard({ steps }: { steps: SetupStep[] }): React.ReactNode {
  if (steps.length === 0) return null;
  return (
    <section aria-labelledby="bot-setup" className={`mb-5 max-w-3xl ${noticeClass('warning')}`}>
      <h2 id="bot-setup" className="text-sm font-semibold">
        To finish setting up
      </h2>
      <ul className="mt-1 divide-y divide-amber-200 dark:divide-amber-900">
        {steps.map((step, index) => (
          <li key={step.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
            <div className="min-w-0 flex-1 basis-56">
              <div className="text-sm font-medium break-words">{step.title}</div>
              <div className="text-xs">{step.detail}</div>
            </div>
            <Link
              href={step.action.href}
              className={buttonClass(index === 0 ? 'primary' : 'secondary', 'sm')}
            >
              {step.action.label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
