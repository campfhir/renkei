import { defineDomain } from '../../domain';
import { postgresNotifications } from './postgres';

export const notifications = defineDomain({ postgres: postgresNotifications });
export type * from './types';
