import { defineDomain } from '../../domain';
import { postgresOAuthTokens } from './postgres';

export const oauthTokens = defineDomain({ postgres: postgresOAuthTokens });
export type * from './types';
