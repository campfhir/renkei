import { defineDomain } from '../../domain';
import { memoryBriefings } from './memory';
import { postgresBriefings } from './postgres';

export const briefings = defineDomain({
  postgres: postgresBriefings,
  memory: memoryBriefings,
});
export type * from './types';
