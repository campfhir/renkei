import { defineDomain } from '../../domain';
import { postgresSandboxSecrets } from './postgres';

export const sandboxSecrets = defineDomain({ postgres: postgresSandboxSecrets });
export type * from './types';
