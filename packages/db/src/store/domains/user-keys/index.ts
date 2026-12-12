import { defineDomain } from '../../domain';
import { postgresUserKeys } from './postgres';

export const userKeys = defineDomain({ postgres: postgresUserKeys });
export type * from './types';
