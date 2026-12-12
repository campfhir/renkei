import { defineDomain } from '../../domain';
import { postgresChats } from './postgres';

export const chats = defineDomain({ postgres: postgresChats });
export type * from './types';
