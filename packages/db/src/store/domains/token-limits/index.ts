import { defineDomain } from '../../domain';
import { postgresTokenLimits } from './postgres';

export const tokenLimits = defineDomain({ postgres: postgresTokenLimits });
export type * from './types';
