import { defineDomain } from '../../domain';
import { postgresResourceKeys } from './postgres';

export const resourceKeys = defineDomain({ postgres: postgresResourceKeys });
export type * from './types';
