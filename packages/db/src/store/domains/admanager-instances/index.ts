import { defineDomain } from '../../domain';
import { postgresAdmanagerInstances } from './postgres';

export const adManagerInstances = defineDomain({ postgres: postgresAdmanagerInstances });
export type * from './types';
