/**
 * @renkei/agent-llm — bring-your-own model access for agent runs.
 *
 * The platform hosts no models (Decision #8); it holds per-org model
 * configurations (llm_model_configs rows, keys sealed at rest) and speaks
 * each provider's HTTP API through an adapter implementing one contract.
 * Anthropic first; the contract is the part that must not move when
 * OpenAI/Gemini adapters arrive.
 */

export type {
  LlmContentBlock,
  LlmErrorKind,
  LlmMessage,
  LlmProvider,
  LlmRequest,
  LlmResponse,
  LlmStreamEvent,
  LlmStreamOptions,
  LlmToolDef,
  LlmUsage,
  WireRequestCause,
} from './contract';
export {
  transportErrorKind,
  looksLikeContextOverflow,
  wireRequestCauseOf,
  maskCredentialHeaders,
  CREDENTIAL_HEADER_NAMES,
  systemTextOf,
} from './contract';
export { readSseEvents, IdleTimeoutError, type SseEvent } from './sse-reader';
export { createAccumulator, type StreamAccumulator } from './stream-accumulator';
export { streamOrComplete } from './stream-fallback';
export { AnthropicProvider, anthropicSupportsToolSearch, type AnthropicConfig } from './anthropic';
export { OpenAiProvider, type OpenAiConfig } from './openai';
export { OpenAiResponsesProvider, type OpenAiResponsesConfig } from './openai-responses';
export {
  listAvailableModels,
  type AvailableModel,
  type ListModelsConfig,
  type ListModelsError,
} from './models';
export {
  testLlmConnection,
  type TestConnectionConfig,
  type TestConnectionResult,
  type TestConnectionError,
} from './test-connection';
export {
  DEFAULT_DATA_HANDLING,
  PROVIDER_RETENTIONS,
  dataHandlingOf,
  dataHandlingWarning,
  isPhiConnectorTool,
  isProviderRetention,
  phiCoveredModelRefusal,
  PHI_CONNECTOR_TOOL_PREFIXES,
  type LlmDataHandling,
  type ProviderRetention,
} from './data-handling';
export {
  contextWindowOfLlm,
  imageSurfaceOf,
  invalidateLlmCache,
  isImageModelSettings,
  resolveAgentLlm,
  resolveImageModel,
  type ResolveLlmError,
  type ResolvedImageModel,
  type ResolvedLlm,
} from './resolve';
export {
  generateImage,
  IMAGE_SURFACES,
  type GeneratedImage,
  type ImageErrorKind,
  type ImageModelConfig,
  type ImageRequest,
  type ImageUsage,
  type ImageSurface,
} from './images';

export {
  CHARS_PER_TOKEN,
  COMPACT_WINDOW_FRACTION,
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  ESTIMATE_CHARS_PER_TOKEN,
  MIN_TRANSCRIPT_CHARS,
  RECENT_MESSAGES,
  blockChars,
  contextWindowOf,
  fitMessages,
  messagesChars,
  overCompactionThreshold,
  transcriptBudgetChars,
  type FitResult,
} from './context-budget';

export {
  INPUT_BUCKETS,
  OUTPUT_BUCKETS,
  addBreakdowns,
  apportion,
  breakdownOf,
  emptyBreakdown,
  joinSections,
  replyWeights,
  requestWeights,
  splitSections,
  type BreakdownOptions,
  type InputBucket,
  type OutputBucket,
  type PromptSection,
  type TokenBreakdown,
} from './usage-breakdown';
