import type { TokenBucketsRecord, UsageBucketsRecord } from './types';

export const ZERO_BUCKETS: UsageBucketsRecord = {
  today: 0,
  yesterday: 0,
  week: 0,
  month: 0,
  quarter: 0,
  year: 0,
  allTime: 0,
};

export const ZERO_TOKEN_BUCKETS: TokenBucketsRecord = {
  input: ZERO_BUCKETS,
  output: ZERO_BUCKETS,
  cacheRead: ZERO_BUCKETS,
  cacheWrite: ZERO_BUCKETS,
};
