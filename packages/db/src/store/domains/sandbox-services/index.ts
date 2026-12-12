import { defineDomain } from '../../domain';
import { postgresSandboxServices } from './postgres';

export const sandboxServices = defineDomain({ postgres: postgresSandboxServices });
export type * from './types';
