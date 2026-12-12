import { defineDomain } from '../../domain';
import { postgresFileShares } from './postgres';

export const fileShares = defineDomain({ postgres: postgresFileShares });
export type * from './types';
