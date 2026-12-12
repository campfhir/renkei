import { defineDomain } from '../../domain';
import { postgresRunTokens } from './postgres';

export const runTokens = defineDomain({ postgres: postgresRunTokens });
export type * from './types';
