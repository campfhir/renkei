import { defineDomain } from '../../domain';
import { postgresCiBlocks } from './postgres';

export const ciBlocks = defineDomain({ postgres: postgresCiBlocks });
export type * from './types';
