import { defineDomain } from '../../domain';
import { postgresBatchJobSchedules } from './postgres';

export const batchJobSchedules = defineDomain({ postgres: postgresBatchJobSchedules });
export type * from './types';
