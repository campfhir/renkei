import { defineDomain } from '../../domain';
import { postgresArtifactBulkJobs } from './postgres';

export const artifactBulkJobs = defineDomain({ postgres: postgresArtifactBulkJobs });
export type * from './types';
