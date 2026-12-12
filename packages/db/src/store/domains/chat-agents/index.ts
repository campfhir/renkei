import { defineDomain } from '../../domain';
import { postgresChatAgents } from './postgres';

export const chatAgents = defineDomain({ postgres: postgresChatAgents });
export type * from './types';
