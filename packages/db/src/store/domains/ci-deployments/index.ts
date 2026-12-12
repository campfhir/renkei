import { defineDomain } from '../../domain';
import { postgresCiDeployments } from './postgres';

export const ciDeployments = defineDomain({ postgres: postgresCiDeployments });
export type * from './types';
