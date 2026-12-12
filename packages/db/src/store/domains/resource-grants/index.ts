import { defineDomain } from '../../domain';
import { postgresResourceGrants } from './postgres';

export const resourceGrants = defineDomain({ postgres: postgresResourceGrants });
export type * from './types';
