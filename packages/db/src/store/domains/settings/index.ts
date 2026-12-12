import { defineDomain } from '../../domain';
import { postgresSettings } from './postgres';

export const settings = defineDomain({ postgres: postgresSettings });
export type * from './types';
