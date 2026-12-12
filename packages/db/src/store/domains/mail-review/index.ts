import { defineDomain } from '../../domain';
import { postgresMailReview } from './postgres';

export const mailReview = defineDomain({ postgres: postgresMailReview });
export type * from './types';
