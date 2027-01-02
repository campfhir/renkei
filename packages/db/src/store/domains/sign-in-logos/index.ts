import { defineDomain } from '../../domain';
import { postgresSignInLogos } from './postgres';

export const signInLogos = defineDomain({ postgres: postgresSignInLogos });
export type * from './types';
