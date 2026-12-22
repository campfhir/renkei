/** Repositories for the pipeline, environment, deployment and health scenarios. */

import type { Row } from '../../rows';
import { at, uid } from '../chats/fixtures';

export const REPO = { portal: uid(1601), intake: uid(1602), other: uid(1603) };

const repository = (id: string, fullName: string, minute: number): Row<'ci_repositories'> => ({
  id,
  host: 'github',
  full_name: fullName,
  repo_key: fullName,
  created_at: at(minute),
  updated_at: at(minute),
});

export const repositories: Row<'ci_repositories'>[] = [
  repository(REPO.portal, 'acme/portal', 1),
  repository(REPO.intake, 'acme/intake', 2),
  repository(REPO.other, 'acme/other', 3),
];
