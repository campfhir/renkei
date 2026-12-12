import { defineDomain } from '../../domain';
import { postgresSandboxWorkspaces } from './postgres';

export const sandboxWorkspaces = defineDomain({ postgres: postgresSandboxWorkspaces });
export type * from './types';
