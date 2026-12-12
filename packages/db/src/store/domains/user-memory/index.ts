import { defineDomain } from '../../domain';
import { postgresUserMemory } from './postgres';

export const userMemory = defineDomain({ postgres: postgresUserMemory });
export type * from './types';
