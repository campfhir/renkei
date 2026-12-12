import { defineDomain } from '../../domain';
import { postgresPlatformSettings } from './postgres';

export const platformSettings = defineDomain({ postgres: postgresPlatformSettings });
export type * from './types';
