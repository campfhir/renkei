import { defineDomain } from '../../domain';
import { postgresDelegateSigningKeys } from './postgres';

export const delegateSigningKeys = defineDomain({ postgres: postgresDelegateSigningKeys });
export type * from './types';
