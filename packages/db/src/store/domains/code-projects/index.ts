import { defineDomain } from '../../domain';
import { postgresCodeProjects } from './postgres';

export const codeProjects = defineDomain({ postgres: postgresCodeProjects });
export type * from './types';
