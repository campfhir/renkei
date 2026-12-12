import { defineDomain } from '../../domain';
import { postgresFabricOperations } from './postgres';

export const fabricOperations = defineDomain({ postgres: postgresFabricOperations });
export type * from './types';
