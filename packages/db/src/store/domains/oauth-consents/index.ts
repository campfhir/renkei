import { defineDomain } from '../../domain';
import { postgresOAuthConsents } from './postgres';

export const oauthConsents = defineDomain({ postgres: postgresOAuthConsents });
export type * from './types';
