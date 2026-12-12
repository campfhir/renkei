/**
 * Why a save of a bot was refused, in one line for the screen that sent it.
 *
 * The save (PUT /api/agents/{id}) answers a refusal two ways: `{ error }`
 * for a request it could not read at all, and `{ issues: [{ path, message }] }`
 * for a bot it read and will not store (a watch with no rule, a name
 * already taken). A screen that changes one thing has one place to say
 * why, so the issues are read out one after the other.
 */

import { isRecord, isString } from '@renkei/guards';

export function saveRefusal(answer: unknown, fallback: string): string {
  if (!isRecord(answer)) return fallback;
  if (isString(answer.error) && answer.error.trim()) return answer.error;
  const issues = Array.isArray(answer.issues) ? answer.issues : [];
  const messages = issues.flatMap((issue) =>
    isRecord(issue) && isString(issue.message) && issue.message.trim() ? [issue.message] : []
  );
  return messages.length > 0 ? messages.join(' ') : fallback;
}
