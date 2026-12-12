import { defineDomain } from '../../domain';
import { postgresOidcConfig } from './postgres';

export const oidcConfig = defineDomain({ postgres: postgresOidcConfig });
export type * from './types';
