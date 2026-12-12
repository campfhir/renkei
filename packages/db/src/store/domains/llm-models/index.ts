import { defineDomain } from '../../domain';
import { postgresLlmModels } from './postgres';

export const llmModels = defineDomain({ postgres: postgresLlmModels });
export type * from './types';
