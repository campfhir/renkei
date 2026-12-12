import { defineDomain } from '../../domain';
import { postgresSandboxFiles } from './postgres';

export const sandboxFiles = defineDomain({ postgres: postgresSandboxFiles });
export type * from './types';
