import { defineDomain } from '../../domain';
import { postgresCliSignIns } from './postgres';

export const cliSignIns = defineDomain({ postgres: postgresCliSignIns });
export type * from './types';
