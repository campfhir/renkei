import { defineDomain } from '../../domain';
import { postgresUserPreferences } from './postgres';

export const userPreferences = defineDomain({ postgres: postgresUserPreferences });
export type * from './types';
