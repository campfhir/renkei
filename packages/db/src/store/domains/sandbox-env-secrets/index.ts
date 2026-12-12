import { defineDomain } from '../../domain';
import { postgresSandboxEnvSecrets } from './postgres';

export const sandboxEnvSecrets = defineDomain({ postgres: postgresSandboxEnvSecrets });
export type * from './types';
