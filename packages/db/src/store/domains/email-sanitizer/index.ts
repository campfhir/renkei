import { defineDomain } from '../../domain';
import { postgresEmailSanitizer } from './postgres';

export const emailSanitizer = defineDomain({ postgres: postgresEmailSanitizer });
export type * from './types';
