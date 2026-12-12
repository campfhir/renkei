import { defineDomain } from '../../domain';
import { postgresCodeTemplates } from './postgres';

export const codeTemplates = defineDomain({ postgres: postgresCodeTemplates });
export type * from './types';
