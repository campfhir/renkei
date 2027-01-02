/**
 * Every area of the data store, by the key callers reach it under:
 * `getDataStore().<key>`. Adding an area is a folder beside these (see
 * ../domain.ts) and one line here and one in ./scenarios.ts.
 */

import { batchJobSchedules } from './batch-job-schedules';
import { batchJobs } from './batch-jobs';
import { auditEvents } from './audit-events';
import { agentDrafts } from './agent-drafts';
import { agentOptimizations } from './agent-optimizations';
import { agentRuns } from './agent-runs';
import { agentUsage } from './agent-usage';
import { agents } from './agents';
import { coachMarks } from './coach-marks';
import { eventLog } from './event-log';
import { identities } from './identities';
import { llmModels } from './llm-models';
import { notifications } from './notifications';
import { oidcConfig } from './oidc-config';
import { orgAccess } from './org-access';
import { scheduleCalendars } from './schedule-calendars';
import { sessions } from './sessions';
import { settings } from './settings';
import { usage } from './usage';
import { userPreferences } from './user-preferences';
import { artifactBulkJobs } from './artifact-bulk-jobs';
import { jiraSpaceTemplates } from './jira-space-templates';
import { salesforceGrants } from './salesforce-grants';
import { connectorConfigs } from './connector-configs';
import { providerGrants } from './provider-grants';
import { mcpServers } from './mcp-servers';
import { fileShares } from './file-shares';
import { mirthInstances } from './mirth-instances';
import { adManagerInstances } from './admanager-instances';
import { emailSanitizer } from './email-sanitizer';
import { mailReview } from './mail-review';
import { resourceGrants } from './resource-grants';
import { chats } from './chats';
import { chatThreads } from './chat-threads';
import { spaces } from './spaces';
import { promptLibraries } from './prompt-libraries';
import { projects } from './projects';
import { userMemory } from './user-memory';
import { chatTasks } from './chat-tasks';
import { chatAgents } from './chat-agents';
import { artifacts } from './artifacts';
import { codeSpaces } from './code-spaces';
import { codeTemplates } from './code-templates';
import { ciBlocks } from './ci-blocks';
import { ciDeployments } from './ci-deployments';
import { ciEnvironments } from './ci-environments';
import { ciHealth } from './ci-health-checkins';
import { ciPipelines } from './ci-pipelines';
import { ciRepositories } from './ci-repositories';
import { ciTargets } from './ci-targets';
import { chatModels } from './chat-models';
import { actionableItems } from './actionable-items';
import { firstRun } from './first-run';
import { personContext } from './person-context';
import { teams } from './teams';
import { logins } from './logins';
import { passwordLogins } from './password-logins';
import { projectInvites } from './project-invites';
import { accessRequests } from './access-requests';
import { roles } from './roles';
import { signInProviders } from './sign-in-providers';
import { oauthConsents } from './oauth-consents';
import { deviceKeyRequests } from './device-key-requests';
import { cliSignIns } from './cli-sign-ins';
import { briefings } from './briefings';
import { codeMachines } from './code-machines';
import { personalAccount } from './personal-account';
import { activityLogs } from './activity-logs';
import { toolUsage } from './tool-usage';
import { tokenLimits } from './token-limits';
import { knowledgeChunks } from './knowledge-chunks';
import { pendingSignins } from './pending-signins';
import { webhookSubscriptions } from './webhook-subscriptions';
import { uploadSlots } from './upload-slots';
import { fileTransfers } from './file-transfers';
import { uploads } from './uploads';
import { platformSettings } from './platform-settings';
import { userKeys } from './user-keys';
import { queues } from './queues';
import { runTokens } from './run-tokens';
import { toolScriptRuns } from './tool-script-runs';
import { reports } from './reports';
import { knowledgeReindexRuns } from './knowledge-reindex-runs';
import { oauthTokens } from './oauth-tokens';
import { phiAccess } from './phi-access';
import { mailBulkJobs } from './mail-bulk-jobs';
import { webexSentMessages } from './webex-sent-messages';
import { organizationAccounts } from './organization-accounts';
import { webexDirtyWindows } from './webex-dirty-windows';
import { toolSurface } from './tool-surface';
import { contentWatches } from './content-watches';
import { sandboxFiles } from './sandbox-files';
import { sandboxWorkspaces } from './sandbox-workspaces';
import { sandboxInstances } from './sandbox-instances';
import { sandboxes } from './sandboxes';
import { sandboxArchives } from './sandbox-archives';
import { sandboxSecrets } from './sandbox-secrets';
import { sandboxServices } from './sandbox-services';
import { codeServiceImageRules } from './code-service-image-rules';
import { sandboxEnvSecrets } from './sandbox-env-secrets';
import { sandboxCrawls } from './sandbox-crawls';
import { resourceKeys } from './resource-keys';
import { delegateSigningKeys } from './delegate-signing-keys';
import { messageSigningKeys } from './message-signing-keys';
import { signInLogos } from './sign-in-logos';
import { delegateAccessEvents } from './delegate-access-events';
import { delegateGitTickets } from './delegate-git-tickets';
import { fabricOperations } from './fabric-operations';
import { ciAssistantJobs } from './ci-assistant-jobs';
import { sealedEnvelopes } from './sealed-envelopes';
import { legacyEnvelopes } from './legacy-envelopes';
import { advisoryLocks } from './advisory-locks';
import { photos } from './photos';
import { agentTriggerFirings } from './agent-trigger-firings';

export const DOMAINS = {
  sessions,
  identities,
  userPreferences,
  settings,
  coachMarks,
  photos,
  notifications,
  artifactBulkJobs,
  jiraSpaceTemplates,
  salesforceGrants,
  batchJobs,
  batchJobSchedules,
  auditEvents,
  eventLog,
  oidcConfig,
  llmModels,
  scheduleCalendars,
  orgAccess,
  usage,
  tokenLimits,
  agents,
  agentRuns,
  agentUsage,
  agentOptimizations,
  agentDrafts,
  connectorConfigs,
  providerGrants,
  mcpServers,
  fileShares,
  mirthInstances,
  adManagerInstances,
  emailSanitizer,
  mailReview,
  resourceGrants,
  chats,
  chatThreads,
  spaces,
  promptLibraries,
  projects,
  userMemory,
  chatTasks,
  chatAgents,
  artifacts,
  codeSpaces,
  codeTemplates,
  ciBlocks,
  ciDeployments,
  ciEnvironments,
  ciHealth,
  ciPipelines,
  ciRepositories,
  ciTargets,
  chatModels,
  actionableItems,
  firstRun,
  personContext,
  teams,
  logins,
  passwordLogins,
  projectInvites,
  accessRequests,
  roles,
  signInProviders,
  oauthConsents,
  deviceKeyRequests,
  cliSignIns,
  briefings,
  codeMachines,
  personalAccount,
  activityLogs,
  toolUsage,
  knowledgeChunks,
  pendingSignins,
  webhookSubscriptions,
  uploadSlots,
  fileTransfers,
  uploads,
  platformSettings,
  userKeys,
  queues,
  runTokens,
  toolScriptRuns,
  reports,
  knowledgeReindexRuns,
  oauthTokens,
  phiAccess,
  mailBulkJobs,
  webexSentMessages,
  organizationAccounts,
  toolSurface,
  contentWatches,
  sandboxFiles,
  sandboxWorkspaces,
  sandboxInstances,
  sandboxes,
  sandboxArchives,
  sandboxSecrets,
  sandboxServices,
  codeServiceImageRules,
  sandboxEnvSecrets,
  sandboxCrawls,
  webexDirtyWindows,
  resourceKeys,
  delegateSigningKeys,
  messageSigningKeys,
  signInLogos,
  delegateAccessEvents,
  delegateGitTickets,
  fabricOperations,
  ciAssistantJobs,
  sealedEnvelopes,
  legacyEnvelopes,
  advisoryLocks,
  agentTriggerFirings,
};
