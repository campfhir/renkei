import { defineDomain } from '../../domain';
import { postgresFirstRun } from './postgres';

export const firstRun = defineDomain({ postgres: postgresFirstRun });
export type * from './types';
