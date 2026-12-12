import { defineDomain } from '../../domain';
import { postgresCiTargets } from './postgres';

export const ciTargets = defineDomain({ postgres: postgresCiTargets });
export type * from './types';
