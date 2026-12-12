import { defineDomain } from '../../domain';
import { postgresOrganizationAccounts } from './postgres';

export const organizationAccounts = defineDomain({ postgres: postgresOrganizationAccounts });
export type * from './types';
