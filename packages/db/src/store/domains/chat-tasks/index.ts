import { defineDomain } from '../../domain';
import { postgresChatTasks } from './postgres';

export const chatTasks = defineDomain({ postgres: postgresChatTasks });
export type * from './types';
