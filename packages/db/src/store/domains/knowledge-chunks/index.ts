import { defineDomain } from '../../domain';
import { postgresKnowledgeChunks } from './postgres';

export const knowledgeChunks = defineDomain({ postgres: postgresKnowledgeChunks });
export type * from './types';
