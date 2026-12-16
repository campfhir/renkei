/**
 * why: unlike connector-fileshares and connector-onbase, this package does its
 * own HTTP. OCR is a normal internet SaaS call with no on-prem host and no
 * per-user OAuth to isolate, so there is no dedicated worker process: apps/web
 * and apps/worker both call `callMistralOcr` directly.
 */

export type { MistralOcrConfig, MistralOcrPage, MistralOcrResult, MistralOcrError } from './types';

export { callMistralOcr, describeMistralOcrError } from './client';
export type { MistralOcrInput, MistralOcrCallOptions, MistralOcrLogger } from './client';

export {
  resolveMistralOcrConfig,
  MISTRAL_OCR_CONNECTOR,
  DEFAULT_MISTRAL_OCR_MODEL,
} from './config';
export type { ResolveMistralOcrError } from './config';
