import { defineDomain } from '../../domain';
import { postgresMailBulkJobs } from './postgres';

export const mailBulkJobs = defineDomain({ postgres: postgresMailBulkJobs });
export type * from './types';
