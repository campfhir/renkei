import { defineDomain } from '../../domain';
import { postgresDelegateAccessEvents } from './postgres';

export const delegateAccessEvents = defineDomain({ postgres: postgresDelegateAccessEvents });
export type * from './types';
