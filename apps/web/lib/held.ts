/**
 * What a person holds, for the ceiling on what they can be given inside
 * a project or a space (lib/projects/ceiling.ts, lib/chat/space-ceiling.ts):
 * their roles' permissions and their own, as of now, so a role taken
 * back in the organization is felt on the next request. Apart so a test
 * of a project's or a space's own rules can say everyone holds
 * everything.
 */

import { permissionsNow } from '@/lib/roles';

export const heldBy = (subject: string): Promise<string[]> => permissionsNow(subject);
