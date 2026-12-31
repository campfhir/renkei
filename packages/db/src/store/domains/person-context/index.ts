import { defineDomain } from '../../domain';
import { postgresPersonContext } from './postgres';

export const personContext = defineDomain({ postgres: postgresPersonContext });
export type * from './types';
