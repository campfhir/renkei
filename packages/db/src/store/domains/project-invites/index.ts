import { defineDomain } from '../../domain';
import { postgresProjectInvites } from './postgres';

export const projectInvites = defineDomain({ postgres: postgresProjectInvites });
export type * from './types';
