import { defineDomain } from '../../domain';
import { postgresEventLog } from './postgres';

export const eventLog = defineDomain({ postgres: postgresEventLog });
export type * from './types';
