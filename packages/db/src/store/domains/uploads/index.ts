import { defineDomain } from '../../domain';
import { postgresUploads } from './postgres';

export const uploads = defineDomain({ postgres: postgresUploads });
export type * from './types';
