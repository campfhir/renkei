import { defineDomain } from '../../domain';
import { postgresProviderGrants } from './postgres';

export const providerGrants = defineDomain({ postgres: postgresProviderGrants });
export type * from './types';
