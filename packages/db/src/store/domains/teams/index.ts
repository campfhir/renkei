import { defineDomain } from '../../domain';
import { postgresTeams } from './postgres';

export const teams = defineDomain({ postgres: postgresTeams });
export type * from './types';
