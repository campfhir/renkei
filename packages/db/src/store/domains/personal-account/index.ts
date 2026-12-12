import { defineDomain } from '../../domain';
import { postgresPersonalAccount } from './postgres';

export const personalAccount = defineDomain({ postgres: postgresPersonalAccount });
export type * from './types';
