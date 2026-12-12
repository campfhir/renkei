import { defineDomain } from '../../domain';
import { postgresActionableItems } from './postgres';

export const actionableItems = defineDomain({ postgres: postgresActionableItems });
export type * from './types';
