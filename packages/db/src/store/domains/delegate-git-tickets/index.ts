import { defineDomain } from '../../domain';
import { postgresDelegateGitTickets } from './postgres';

export const delegateGitTickets = defineDomain({ postgres: postgresDelegateGitTickets });
export type * from './types';
