import { defineDomain } from '../../domain';
import { postgresCiRepositories } from './postgres';

export const ciRepositories = defineDomain({ postgres: postgresCiRepositories });
export type * from './types';
