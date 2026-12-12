import { defineDomain } from '../../domain';
import { postgresSessions } from './postgres';

export const sessions = defineDomain({ postgres: postgresSessions });
export type * from './types';
