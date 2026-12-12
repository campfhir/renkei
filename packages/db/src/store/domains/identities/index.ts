import { defineDomain } from '../../domain';
import { postgresIdentities } from './postgres';

export const identities = defineDomain({ postgres: postgresIdentities });
export type * from './types';
