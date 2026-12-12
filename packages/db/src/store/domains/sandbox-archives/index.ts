import { defineDomain } from '../../domain';
import { postgresSandboxArchives } from './postgres';

export const sandboxArchives = defineDomain({ postgres: postgresSandboxArchives });
export type * from './types';
