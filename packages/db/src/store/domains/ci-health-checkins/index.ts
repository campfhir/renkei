import { defineDomain } from '../../domain';
import { postgresCiHealth } from './postgres';

export const ciHealth = defineDomain({ postgres: postgresCiHealth });
export type * from './types';
