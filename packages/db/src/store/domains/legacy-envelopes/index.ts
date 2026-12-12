import { defineDomain } from '../../domain';
import { postgresLegacyEnvelopes } from './postgres';

export const legacyEnvelopes = defineDomain({ postgres: postgresLegacyEnvelopes });
export type * from './types';
