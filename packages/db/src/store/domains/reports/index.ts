import { defineDomain } from '../../domain';
import { postgresReports } from './postgres';

export const reports = defineDomain({ postgres: postgresReports });
export type * from './types';
