import { defineDomain } from '../../domain';
import { postgresCiEnvironments } from './postgres';

export const ciEnvironments = defineDomain({ postgres: postgresCiEnvironments });
export type * from './types';
