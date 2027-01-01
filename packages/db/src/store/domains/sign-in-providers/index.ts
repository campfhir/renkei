import { defineDomain } from '../../domain';
import { postgresSignInProviders } from './postgres';

export const signInProviders = defineDomain({ postgres: postgresSignInProviders });
export type * from './types';
