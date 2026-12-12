import { defineDomain } from '../../domain';
import { postgresScheduleCalendars } from './postgres';

export const scheduleCalendars = defineDomain({ postgres: postgresScheduleCalendars });
export type * from './types';
