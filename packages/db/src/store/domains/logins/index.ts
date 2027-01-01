import { defineDomain } from '../../domain';
import { postgresLogins } from './postgres';

export const logins = defineDomain({ postgres: postgresLogins });
export type * from './types';
