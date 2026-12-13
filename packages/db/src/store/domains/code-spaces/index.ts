import { defineDomain } from '../../domain';
import { postgresCodeSpaces } from './postgres';

export const codeSpaces = defineDomain({ postgres: postgresCodeSpaces });
export type * from './types';
