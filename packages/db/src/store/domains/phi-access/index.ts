import { defineDomain } from '../../domain';
import { postgresPhiAccess } from './postgres';

export const phiAccess = defineDomain({ postgres: postgresPhiAccess });
export type * from './types';
