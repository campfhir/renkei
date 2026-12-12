import { defineDomain } from '../../domain';
import { postgresSalesforceGrants } from './postgres';

export const salesforceGrants = defineDomain({ postgres: postgresSalesforceGrants });
export type * from './types';
