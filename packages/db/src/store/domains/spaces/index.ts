import { defineDomain } from '../../domain';
import { postgresSpaces } from './postgres';

export const spaces = defineDomain({ postgres: postgresSpaces });
export type * from './types';
