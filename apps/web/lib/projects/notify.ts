/**
 * Telling people on a project that something is waiting on them, or
 * that what they were waiting for was answered: a charter sent for
 * their yes, a deliverable handed in for their sign-off, and the answer
 * to each. A row in their notifications and a push to their devices.
 * Never to the person who did it, and fire-and-forget: a notification
 * must not fail or slow the step it describes.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { loadKeyring } from '@renkei/crypto';
import { sendPush } from '@renkei/notifications';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export type ProjectNotificationKind =
  | 'project_charter_waiting'
  | 'project_charter_approved'
  | 'project_charter_sent_back'
  | 'project_sign_off_waiting'
  | 'project_signed_off'
  | 'project_sent_back'
  | 'project_blocked'
  | 'project_risk_raised'
  | 'project_closed'
  | 'project_reopened'
  | 'project_request_waiting'
  | 'project_request_answered'
  | 'project_decision_open'
  | 'project_decided'
  | 'project_update_drafted'
  | 'project_update_posted'
  | 'project_update_corrected';

export function notifyProject(input: {
  kind: ProjectNotificationKind;
  /** Who did it: they are not told, unless a bot did it for them. */
  actorSubject: string;
  /** A bot acted for `actorSubject`: they hear of it like anyone else it concerns. */
  tellActor?: boolean;
  to: readonly (string | null)[];
  headline: string;
  projectName: string;
  /** Where the notification opens. */
  refUrl: string;
}): void {
  const readers = [...new Set(input.to)].filter(
    (subject): subject is string =>
      subject !== null && (input.tellActor === true || subject !== input.actorSubject)
  );
  void (async () => {
    const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
    for (const subject of readers) {
      const id = randomUUID();
      await getDataStore().notifications.insert({
        id,
        subject,
        kind: input.kind,
        category: null,
        connector: null,
        tool: null,
        entity: 'project',
        headline: input.headline,
        refUrl: input.refUrl,
        agentId: null,
        agentName: null,
        runId: null,
        meta: null,
      });
      if (!keyring.ok) continue;
      void sendPush(
        subject,
        keyring.val,
        {
          title: input.headline,
          body: input.projectName,
          tag: id,
          refUrl: input.refUrl,
          notificationId: id,
          appPath: input.refUrl,
        },
        {
          log: (message, meta) =>
            logger.warn(message, { component: 'projects/notify', subject, ...meta }),
        }
      );
    }
  })().catch(async (error: unknown) => {
    logger.warn(
      '{actor} did something on the project "{project}" that others wait on, but they were not all told: {error}',
      {
        component: 'projects/notify',
        ...(await whoIs(input.actorSubject)),
        project: input.projectName,
        kind: input.kind,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  });
}
