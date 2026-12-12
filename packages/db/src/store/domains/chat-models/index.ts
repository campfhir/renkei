import { defineDomain } from '../../domain';
import { postgresChatModels } from './postgres';

export const chatModels = defineDomain({ postgres: postgresChatModels });
export type * from './types';
