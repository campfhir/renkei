import { defineDomain } from '../../domain';
import { postgresMirthInstances } from './postgres';

export const mirthInstances = defineDomain({ postgres: postgresMirthInstances });
export type * from './types';
