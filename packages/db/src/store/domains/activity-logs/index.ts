import { defineDomain } from '../../domain';
import { postgresActivityLogs } from './postgres';

export const activityLogs = defineDomain({ postgres: postgresActivityLogs });
export type * from './types';
