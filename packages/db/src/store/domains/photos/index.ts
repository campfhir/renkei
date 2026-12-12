import { defineDomain } from '../../domain';
import { postgresPhotos } from './postgres';

export const photos = defineDomain({ postgres: postgresPhotos });
export type * from './types';
