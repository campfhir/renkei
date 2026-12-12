import { defineDomain } from '../../domain';
import { postgresDeviceKeyRequests } from './postgres';

export const deviceKeyRequests = defineDomain({ postgres: postgresDeviceKeyRequests });
export type * from './types';
