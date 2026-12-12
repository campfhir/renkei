import { defineDomain } from '../../domain';
import { postgresPromptLibraries } from './postgres';

export const promptLibraries = defineDomain({ postgres: postgresPromptLibraries });
export type * from './types';
