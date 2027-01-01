import { defineDomain } from '../../domain';
import { postgresPersonAccess } from './postgres';

export const personAccess = defineDomain({ postgres: postgresPersonAccess });
export type * from './types';
