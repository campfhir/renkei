import { defineDomain } from '../../domain';
import { postgresCiPipelines } from './postgres';

export const ciPipelines = defineDomain({ postgres: postgresCiPipelines });
export type * from './types';
