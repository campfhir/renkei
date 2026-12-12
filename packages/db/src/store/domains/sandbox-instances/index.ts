import { defineDomain } from '../../domain';
import { postgresSandboxInstances } from './postgres';

export const sandboxInstances = defineDomain({ postgres: postgresSandboxInstances });
export type * from './types';
