import { defineDomain } from '../../domain';
import { postgresBriefings } from './postgres';

export const briefings = defineDomain({ postgres: postgresBriefings });
export type * from './types';
