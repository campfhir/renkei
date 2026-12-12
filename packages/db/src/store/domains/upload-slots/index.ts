import { defineDomain } from '../../domain';
import { postgresUploadSlots } from './postgres';

export const uploadSlots = defineDomain({ postgres: postgresUploadSlots });
export type * from './types';
