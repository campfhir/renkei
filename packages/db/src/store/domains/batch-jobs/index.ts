import { defineDomain } from '../../domain';
import { postgresBatchJobs } from './postgres';

export const batchJobs = defineDomain({ postgres: postgresBatchJobs });
export type * from './types';
