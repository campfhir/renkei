import { defineDomain } from '../../domain';
import { postgresRoles } from './postgres';

export const roles = defineDomain({ postgres: postgresRoles });
export type * from './types';
