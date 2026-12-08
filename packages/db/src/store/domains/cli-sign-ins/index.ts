import { defineDomain } from '../../domain';
import { memoryCliSignIns } from './memory';
import { postgresCliSignIns } from './postgres';

export const cliSignIns = defineDomain({
  postgres: postgresCliSignIns,
  memory: memoryCliSignIns,
});
export type * from './types';
