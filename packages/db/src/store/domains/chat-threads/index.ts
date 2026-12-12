import { defineDomain } from '../../domain';
import { postgresChatThreads } from './postgres';

export const chatThreads = defineDomain({ postgres: postgresChatThreads });
export type * from './types';
