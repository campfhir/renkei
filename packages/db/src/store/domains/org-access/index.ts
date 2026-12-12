import { defineDomain } from '../../domain';
import { postgresOrgAccess } from './postgres';

export const orgAccess = defineDomain({ postgres: postgresOrgAccess });
export type * from './types';
