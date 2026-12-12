import { defineDomain } from '../../domain';
import { postgresPendingSignins } from './postgres';

export const pendingSignins = defineDomain({ postgres: postgresPendingSignins });
export type * from './types';
