import { defineDomain } from '../../domain';
import { postgresCodeServiceImageRules } from './postgres';

export const codeServiceImageRules = defineDomain({ postgres: postgresCodeServiceImageRules });
export type * from './types';
