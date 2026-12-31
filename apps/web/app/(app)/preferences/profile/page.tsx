import React from 'react';
import { redirect } from 'next/navigation';
import { PERSON_CONTEXT_MAX_CHARS, readPersonContext } from '@renkei/agents/person-context';
import { TEAM_NOTES_MAX_CHARS, teamsCarried } from '@renkei/agents/team-context';
import { Notice, cardClass } from '@renkei/ui';
import FaceButton from '@/components/face-button';
import PersonFace from '@/components/person-face';
import { getIdentityDisplay } from '@/lib/identity';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { PreferencesSectionBody } from '../section-body';
import AboutForm from '../about-form';
import TeamNotesForm from '../team-notes-form';

/**
 * Preferences › Profile: how the person appears to colleagues. Their name
 * and email come from sign-in and are shown, not edited; the photo is
 * theirs to choose. Under them, what they have told Renkei about
 * themselves (about-form.tsx), which their chats and bots read, and what
 * those carry of their teams with their own notes on it
 * (team-notes-form.tsx), for someone who is on a team.
 */
export default async function ProfilePage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/profile`));
  const [identity, about, teams] = await Promise.all([
    getIdentityDisplay(session.subject),
    readPersonContext(session.subject),
    // Nothing of their teams is shown when it will not open; the rest of the page stands.
    teamsCarried(session.subject).catch(() => ({ summary: null, notes: '' })),
  ]);
  const name = identity?.displayName ?? identity?.email ?? session.subject;
  return (
    <PreferencesSectionBody
      title="Profile"
      description="How you appear to the people you work with."
    >
      <section aria-labelledby="profile-photo" className={`${cardClass()} flex items-center gap-5`}>
        <FaceButton
          kind="person"
          id={session.subject}
          label="Change your photo"
          title="Your photo"
          endpoint="/api/account/photo"
          placeholder={<PersonFace subject={session.subject} name={name} size="xl" />}
        >
          <PersonFace subject={session.subject} name={name} size="xl" />
        </FaceButton>
        <div className="min-w-0">
          <h2 id="profile-photo" className="text-sm font-semibold">
            Your photo
          </h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            Shown beside your name, in place of your initials. Press it to choose one.
          </p>
        </div>
      </section>

      <section aria-labelledby="profile-name" className={cardClass()}>
        <h2 id="profile-name" className="text-sm font-semibold">
          Your name
        </h2>
        <dl className="mt-2 space-y-1 text-sm">
          <div className="flex gap-2">
            <dt className="w-16 shrink-0 text-gray-500 dark:text-gray-400">Name</dt>
            <dd className="min-w-0 break-words">{identity?.displayName ?? 'Not given'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-16 shrink-0 text-gray-500 dark:text-gray-400">Email</dt>
            <dd className="min-w-0 break-words">{identity?.email ?? 'Not given'}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          These come from how you sign in, and are changed there.
        </p>
      </section>

      {about.unavailable ? (
        <Notice tone="warning">What you told Renkei about yourself could not be opened.</Notice>
      ) : (
        <AboutForm initial={about.markdown} maxChars={PERSON_CONTEXT_MAX_CHARS} />
      )}

      {teams.summary ? (
        <TeamNotesForm
          summary={teams.summary}
          notes={teams.notes}
          maxChars={TEAM_NOTES_MAX_CHARS}
        />
      ) : null}
    </PreferencesSectionBody>
  );
}
