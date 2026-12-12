import { defineDomain } from '../../domain';
import { postgresKnowledgeReindexRuns } from './postgres';

export const knowledgeReindexRuns = defineDomain({ postgres: postgresKnowledgeReindexRuns });
export type * from './types';
