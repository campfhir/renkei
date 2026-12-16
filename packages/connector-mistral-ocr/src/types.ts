/** invariant: stored in connector_configs under key 'mistral-ocr'. */
export interface MistralOcrConfig {
  /**
   * invariant: the exact Target URI Foundry shows for the deployed model,
   * pasted verbatim by whoever configures the connector and never built by this
   * code.
   *
   * why: Foundry's routing for a given model and region is not this connector's
   * to guess.
   */
  endpoint: string;
  /** example: 'mistral-ocr-4-0'. */
  model: string;
  apiKey: string;
}

export interface MistralOcrPage {
  index: number;
  markdown: string;
}

export interface MistralOcrResult {
  pages: MistralOcrPage[];
  pagesProcessed: number;
}

export type MistralOcrError =
  | { type: 'unconfigured' }
  | { type: 'unreachable'; message: string }
  | { type: 'refused'; status: number; message: string }
  | { type: 'malformed'; message: string };
