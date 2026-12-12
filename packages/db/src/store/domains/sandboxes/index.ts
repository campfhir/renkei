import { defineDomain } from '../../domain';
import { postgresSandboxes } from './postgres';

export const sandboxes = defineDomain({ postgres: postgresSandboxes });
export type * from './types';
