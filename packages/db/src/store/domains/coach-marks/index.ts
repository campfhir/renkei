import { defineDomain } from '../../domain';
import { postgresCoachMarks } from './postgres';

export const coachMarks = defineDomain({ postgres: postgresCoachMarks });
export type * from './types';
