import { defineDomain } from '../../domain';
import { postgresProjects } from './postgres';

export const projects = defineDomain({ postgres: postgresProjects });
export type * from './types';
