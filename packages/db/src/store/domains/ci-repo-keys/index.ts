import { defineDomain } from '../../domain';
import { postgresCiRepoKeys } from './postgres';

export const ciRepoKeys = defineDomain({ postgres: postgresCiRepoKeys });
export type * from './types';
