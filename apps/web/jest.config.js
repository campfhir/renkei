export default {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>'],
  testMatch: ['**/*.test.ts'],
  // `*.integration.test.ts` hits a real Atlassian sandbox over the network
  // and needs credentials from .env.development that this config never
  // loads — see jest.integration.config.js. Left in the default glob, a
  // laptop without those vars (or CI) would get real network failures
  // indistinguishable from a broken test.
  testPathIgnorePatterns: ['/node_modules/', '\\.integration\\.test\\.ts$'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
    // Map to source so ts-jest transforms it; the symlinked node_modules copy
    // would be excluded by transformIgnorePatterns.
    '^@renkei/agents$': '<rootDir>/../../packages/agents/src/index.ts',
    '^@renkei/agents/runs$': '<rootDir>/../../packages/agents/src/runs.ts',
    '^@renkei/agents/person-context$': '<rootDir>/../../packages/agents/src/person-context.ts',
    '^@renkei/agents/team-context$': '<rootDir>/../../packages/agents/src/team-context.ts',
    '^@renkei/agents/step-prompts$': '<rootDir>/../../packages/agents/src/step-prompts.ts',
    '^@renkei/agent-llm$': '<rootDir>/../../packages/agent-llm/src/index.ts',
    '^@renkei/db$': '<rootDir>/../../packages/db/src/index.ts',
    '^@renkei/db/testing$': '<rootDir>/../../packages/db/src/testing/index.ts',
    '^@renkei/user-keys$': '<rootDir>/../../packages/user-keys/src/index.ts',
    '^@renkei/delegate-client$': '<rootDir>/../../packages/delegate-client/src/index.ts',
    // Tests run the delegate in-process (lib/test-support/delegate.ts); the
    // web app itself only ever reaches it over HTTP.
    '^@renkei/worker-delegate$': '<rootDir>/../../apps/worker-delegate/src/server.ts',
    '^@renkei/worker-delegate/embedded$': '<rootDir>/../../apps/worker-delegate/src/embedded.ts',
    '^@renkei/worker-kit$': '<rootDir>/../../packages/worker-kit/src/index.ts',
    '^@renkei/crypto$': '<rootDir>/../../packages/crypto/src/index.ts',
    '^@renkei/guards$': '<rootDir>/../../packages/guards/src/index.ts',
    '^@renkei/notifications$': '<rootDir>/../../packages/notifications/src/index.ts',
    '^@renkei/notifications/pure$': '<rootDir>/../../packages/notifications/src/pure.ts',
    '^@renkei/email-sanitizer$': '<rootDir>/../../packages/email-sanitizer/src/index.ts',
    '^@renkei/provider-grants$': '<rootDir>/../../packages/provider-grants/src/index.ts',
    '^@renkei/capability-registry$': '<rootDir>/../../packages/capability-registry/src/index.ts',
    '^@renkei/connector-fabric$': '<rootDir>/../../packages/connector-fabric/src/index.ts',
    '^@renkei/connector-powerbi$': '<rootDir>/../../packages/connector-powerbi/src/index.ts',
    '^@renkei/connector-fabric/readable$':
      '<rootDir>/../../packages/connector-fabric/src/readable.ts',
    '^@renkei/connector-webex$': '<rootDir>/../../packages/connector-webex/src/index.ts',
    '^@renkei/connector-fileshares$': '<rootDir>/../../packages/connector-fileshares/src/index.ts',
    '^@renkei/fileshares-client$': '<rootDir>/../../packages/fileshares-client/src/index.ts',
    '^@renkei/uploads$': '<rootDir>/../../packages/uploads/src/index.ts',
    '^@renkei/uploads/plan$': '<rootDir>/../../packages/uploads/src/plan.ts',
    '^@renkei/sandbox-client$': '<rootDir>/../../packages/sandbox-client/src/index.ts',
    '^@renkei/batch-jobs-store$': '<rootDir>/../../packages/batch-jobs-store/src/index.ts',
    '^@renkei/connector-mistral-ocr$':
      '<rootDir>/../../packages/connector-mistral-ocr/src/index.ts',
    '^@renkei/connector-onbase$': '<rootDir>/../../packages/connector-onbase/src/index.ts',
    '^@renkei/connector-salesforce$': '<rootDir>/../../packages/connector-salesforce/src/index.ts',
    '^@renkei/ci-blocks$': '<rootDir>/../../packages/ci-blocks/src/index.ts',
    '^@renkei/connector-mcp$': '<rootDir>/../../packages/connector-mcp/src/index.ts',
    '^@renkei/connector-mcp/pure$': '<rootDir>/../../packages/connector-mcp/src/pure.ts',
    '^@renkei/connector-mirth$': '<rootDir>/../../packages/connector-mirth/src/index.ts',
    '^@renkei/connector-mirth/pure$': '<rootDir>/../../packages/connector-mirth/src/pure.ts',
    '^@renkei/connector-admanager$': '<rootDir>/../../packages/connector-admanager/src/index.ts',
    '^@renkei/connector-admanager/pure$':
      '<rootDir>/../../packages/connector-admanager/src/pure.ts',
    '^@renkei/connector-sandbox$': '<rootDir>/../../packages/connector-sandbox/src/index.ts',
    '^@renkei/connector-fileshares/pure$':
      '<rootDir>/../../packages/connector-fileshares/src/pure.ts',
    '^@renkei/connector-config$': '<rootDir>/../../packages/connector-config/src/index.ts',
    '^@renkei/settings$': '<rootDir>/../../packages/settings/src/index.ts',
    '^@renkei/settings/zone-time$': '<rootDir>/../../packages/settings/src/zone-time.ts',
    '^@renkei/briefing$': '<rootDir>/../../packages/briefing/src/index.ts',
    '^@renkei/briefing/schedule$': '<rootDir>/../../packages/briefing/src/schedule.ts',
    '^@renkei/tool-outcomes$': '<rootDir>/../../packages/tool-outcomes/src/index.ts',
    '^@renkei/ui$': '<rootDir>/../../packages/ui/src/index.ts',
    '^@renkei/ui/pure$': '<rootDir>/../../packages/ui/src/pure.ts',
    '^@renkei/user-prefs$': '<rootDir>/../../packages/user-prefs/src/index.ts',
    '^@renkei/user-prefs/prefs$': '<rootDir>/../../packages/user-prefs/src/prefs.ts',
    '^@renkei/gates$': '<rootDir>/../../packages/gates/src/index.ts',
    '^@renkei/redaction$': '<rootDir>/../../packages/redaction/src/index.ts',
    '^@renkei/document-edit$': '<rootDir>/../../packages/document-edit/src/index.ts',
    '^@renkei/document-edit/pure$': '<rootDir>/../../packages/document-edit/src/pure.ts',
    '^@renkei/document-render$': '<rootDir>/../../packages/document-render/src/index.ts',
    '^@renkei/document-text$': '<rootDir>/../../packages/document-text/src/index.ts',
    '^@renkei/knowledge$': '<rootDir>/../../packages/knowledge/src/index.ts',
    '^@renkei/queue$': '<rootDir>/../../packages/queue/src/index.ts',
    '^@renkei/mcp-client$': '<rootDir>/../../packages/mcp-client/src/index.ts',
    '^@renkei/blob-store$': '<rootDir>/../../packages/blob-store/src/index.ts',
    '^@renkei/voice$': '<rootDir>/../../packages/voice/src/index.ts',
  },
  // kysely's, marked's and jose's published builds are ESM-only, and
  // quickjs-emscripten's CJS build keeps a dynamic import() for its wasm
  // variant (pptxgenjs's, for node:fs); suites importing package barrels
  // that reach any of them need them transformed to CJS rather than
  // ignored — the worker-agents pattern.
  transformIgnorePatterns: ['/node_modules/(?!.*(kysely|quickjs|pptxgenjs|marked|jose))'],
  transform: {
    // jose's error classes extend Error and must stay classes (jest.esm-transform.cjs).
    'node_modules/.+/jose/.+\\.js$': '<rootDir>/jest.esm-transform.cjs',
    '^.+\\.(t|j)sx?$': [
      'ts-jest',
      {
        tsconfig: {
          jsx: 'preserve',
          esModuleInterop: true,
          allowJs: true,
        },
      },
    ],
  },
  collectCoverageFrom: ['lib/**/*.ts', '!lib/**/*.test.ts'],
};
