/**
 * why: dependency-free (plain fetch, injected for tests) so the web app can
 * bundle it for its routes and the tests never touch a network.
 */

export * from './provider';
export * from './config';
export {
  AzureSpeechProvider,
  AZURE_MAX_UTTERANCE_SECONDS,
  AZURE_OUTPUT_CONTENT_TYPE,
  buildSsml,
  azureEndpoints,
  describeAzureVoice,
  parseAzureDetection,
  parseAzureVoice,
  prosodyRate,
  escapeXml,
} from './azure-speech';
