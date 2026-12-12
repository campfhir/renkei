import { defineDomain } from '../../domain';
import { postgresChatProjects } from './postgres';

export const chatProjects = defineDomain({ postgres: postgresChatProjects });
export type * from './types';
