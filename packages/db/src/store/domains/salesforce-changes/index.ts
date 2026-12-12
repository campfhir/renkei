import { defineDomain } from '../../domain';
import { postgresSalesforceChanges } from './postgres';

export const salesforceChanges = defineDomain({ postgres: postgresSalesforceChanges });
export type * from './types';
