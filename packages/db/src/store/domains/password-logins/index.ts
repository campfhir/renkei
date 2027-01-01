import { defineDomain } from '../../domain';
import { postgresPasswordLogins } from './postgres';

export const passwordLogins = defineDomain({ postgres: postgresPasswordLogins });
export type * from './types';
