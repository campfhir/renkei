import { defineDomain } from '../../domain';
import { postgresArtifacts } from './postgres';

export const artifacts = defineDomain({ postgres: postgresArtifacts });
export type * from './types';
