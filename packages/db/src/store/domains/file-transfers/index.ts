import { defineDomain } from '../../domain';
import { postgresFileTransfers } from './postgres';

export const fileTransfers = defineDomain({ postgres: postgresFileTransfers });
export type * from './types';
