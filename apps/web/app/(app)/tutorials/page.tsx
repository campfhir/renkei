import React from 'react';
import { redirect } from 'next/navigation';
import { getCoachMarkPrefs } from '@renkei/user-prefs';
import { getOrgSettings } from '@renkei/settings';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { ROLE_OPERATOR } from '@/lib/access';
import { COACH_MARK_TOURS } from '@/lib/coach-marks/tours';
import { toursFor } from '@/lib/coach-marks/select';
import { listCoachMarkProgress } from '@/lib/coach-marks/store';
import TutorialsList from './tutorials-list';

/**
 * why: rows and the preference are read fresh here. This is the page they
 * are changed from, and a minute-old cache would show a tour as unfinished
 * the moment after it was finished.
 */
export default async function TutorialsPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/tutorials`));
  const isOperator = session.roles.includes(ROLE_OPERATOR);

  const [prefs, progress, orgSettings] = await Promise.all([
    getCoachMarkPrefs(session.subject, { fresh: true }),
    listCoachMarkProgress(session.subject),
    getOrgSettings(),
  ]);
  // why: with the org's switch off nothing is offered. A Start button
  // that did nothing would be worse than no button.
  if (orgSettings.ok && !orgSettings.val.coachMarksEnabled) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="mb-1 text-xl font-bold">Tutorials</h1>
        <p
          data-testid="tutorials-off"
          className="rounded-lg border border-dashed border-gray-300 p-6 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-400"
        >
          Guided tours are switched off for this organization. An operator can turn them back on
          under Organization → Settings.
        </p>
      </div>
    );
  }

  // vendor: functions do not cross to a client component, so the list gets the data of each tour.
  const tours = toursFor(COACH_MARK_TOURS, isOperator).map((tour) => ({
    id: tour.id,
    area: tour.area,
    version: tour.version,
    title: tour.title,
    description: tour.description,
    steps: tour.steps.length,
    audience: tour.audience,
  }));

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-1 text-xl font-bold">Tutorials</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        Short guided tours that point out what a page is for. Replay any of them here, or start one
        you have not taken yet.
      </p>
      <TutorialsList tours={tours} progress={progress} autoStart={prefs.autoStart} />
    </div>
  );
}
