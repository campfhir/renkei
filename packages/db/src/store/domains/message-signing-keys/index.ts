import { defineDomain } from '../../domain';
import { postgresMessageSigningKeys } from './postgres';

export const messageSigningKeys = defineDomain({ postgres: postgresMessageSigningKeys });
export type * from './types';
