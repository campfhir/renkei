/** Every domain's scenarios (run by ../scenarios/), in one list. */

import type { Scenario } from '../domain';
import type { DataStore } from '../types';
import { batchJobScheduleScenarios } from './batch-job-schedules/scenarios';
import { batchJobScenarios } from './batch-jobs/scenarios';
import { auditEventScenarios } from './audit-events/scenarios';
import { agentDraftScenarios } from './agent-drafts/scenarios';
import { agentOptimizationScenarios } from './agent-optimizations/scenarios';
import { agentRunScenarios } from './agent-runs/scenarios';
import { agentUsageScenarios } from './agent-usage/scenarios';
import { agentScenarios } from './agents/scenarios';
import { coachMarkScenarios } from './coach-marks/scenarios';
import { photoScenarios } from './photos/scenarios';
import { eventLogScenarios } from './event-log/scenarios';
import { identityScenarios } from './identities/scenarios';
import { llmModelScenarios } from './llm-models/scenarios';
import { notificationScenarios } from './notifications/scenarios';
import { oidcConfigScenarios } from './oidc-config/scenarios';
import { orgAccessScenarios } from './org-access/scenarios';
import { scheduleCalendarScenarios } from './schedule-calendars/scenarios';
import { sessionScenarios } from './sessions/scenarios';
import { settingScenarios } from './settings/scenarios';
import { usageScenarios } from './usage/scenarios';
import { userPreferenceScenarios } from './user-preferences/scenarios';
import { artifactBulkJobScenarios } from './artifact-bulk-jobs/scenarios';
import { jiraSpaceTemplateScenarios } from './jira-space-templates/scenarios';
import { salesforceGrantScenarios } from './salesforce-grants/scenarios';
import { connectorConfigScenarios } from './connector-configs/scenarios';
import { providerGrantScenarios } from './provider-grants/scenarios';
import { mcpServerScenarios } from './mcp-servers/scenarios';
import { fileShareScenarios } from './file-shares/scenarios';
import { mirthInstanceScenarios } from './mirth-instances/scenarios';
import { adManagerInstanceScenarios } from './admanager-instances/scenarios';
import { emailSanitizerScenarios } from './email-sanitizer/scenarios';
import { mailReviewScenarios } from './mail-review/scenarios';
import { resourceGrantScenarios } from './resource-grants/scenarios';
import { chatScenarios } from './chats/scenarios';
import { chatThreadScenarios } from './chat-threads/scenarios';
import { spaceScenarios } from './spaces/scenarios';
import { promptLibraryScenarios } from './prompt-libraries/scenarios';
import { projectScenarios } from './projects/scenarios';
import { userMemoryScenarios } from './user-memory/scenarios';
import { chatTaskScenarios } from './chat-tasks/scenarios';
import { chatAgentScenarios } from './chat-agents/scenarios';
import { artifactScenarios } from './artifacts/scenarios';
import { codeSpaceScenarios } from './code-spaces/scenarios';
import { codeTemplateScenarios } from './code-templates/scenarios';
import { ciBlockScenarios } from './ci-blocks/scenarios';
import { ciDeploymentScenarios } from './ci-deployments/scenarios';
import { ciEnvironmentScenarios } from './ci-environments/scenarios';
import { ciHealthScenarios } from './ci-health-checkins/scenarios';
import { ciPipelineScenarios } from './ci-pipelines/scenarios';
import { ciRepositoryScenarios } from './ci-repositories/scenarios';
import { ciTargetScenarios } from './ci-targets/scenarios';
import { chatModelScenarios } from './chat-models/scenarios';
import { actionableItemScenarios } from './actionable-items/scenarios';
import { firstRunScenarios } from './first-run/scenarios';
import { personContextScenarios } from './person-context/scenarios';
import { teamScenarios } from './teams/scenarios';
import { loginScenarios } from './logins/scenarios';
import { passwordLoginScenarios } from './password-logins/scenarios';
import { projectInviteScenarios } from './project-invites/scenarios';
import { accessRequestScenarios } from './access-requests/scenarios';
import { roleScenarios } from './roles/scenarios';
import { signInProviderScenarios } from './sign-in-providers/scenarios';
import { oauthConsentScenarios } from './oauth-consents/scenarios';
import { deviceKeyRequestScenarios } from './device-key-requests/scenarios';
import { cliSignInScenarios } from './cli-sign-ins/scenarios';
import { briefingScenarios } from './briefings/scenarios';
import { codeMachineScenarios } from './code-machines/scenarios';
import { personalAccountScenarios } from './personal-account/scenarios';
import { activityLogScenarios } from './activity-logs/scenarios';
import { toolUsageScenarios } from './tool-usage/scenarios';
import { tokenLimitScenarios } from './token-limits/scenarios';
import { knowledgeChunkScenarios } from './knowledge-chunks/scenarios';
import { uploadSlotScenarios } from './upload-slots/scenarios';
import { fileTransferScenarios } from './file-transfers/scenarios';
import { uploadScenarios } from './uploads/scenarios';
import { chatTurnEngineScenarios } from './chat-threads/engine-scenarios';
import { platformSettingScenarios } from './platform-settings/scenarios';
import { userKeyScenarios } from './user-keys/scenarios';
import { queueScenarios } from './queues/scenarios';
import { runTokenScenarios } from './run-tokens/scenarios';
import { toolScriptRunScenarios } from './tool-script-runs/scenarios';
import { reportScenarios } from './reports/scenarios';
import { knowledgeReindexRunScenarios } from './knowledge-reindex-runs/scenarios';
import { oauthTokenScenarios } from './oauth-tokens/scenarios';
import { phiAccessScenarios } from './phi-access/scenarios';
import { mailBulkJobScenarios } from './mail-bulk-jobs/scenarios';
import { webexSentMessageScenarios } from './webex-sent-messages/scenarios';
import { organizationAccountScenarios } from './organization-accounts/scenarios';
import { webexDirtyWindowScenarios } from './webex-dirty-windows/scenarios';
import { toolSurfaceScenarios } from './tool-surface/scenarios';
import { contentWatchScenarios } from './content-watches/scenarios';
import { sandboxFileScenarios } from './sandbox-files/scenarios';
import { sandboxWorkspaceScenarios } from './sandbox-workspaces/scenarios';
import { sandboxSecretScenarios } from './sandbox-secrets/scenarios';
import { sandboxServiceScenarios } from './sandbox-services/scenarios';
import { codeServiceImageRuleScenarios } from './code-service-image-rules/scenarios';
import { sandboxEnvSecretScenarios } from './sandbox-env-secrets/scenarios';
import { sandboxCrawlScenarios } from './sandbox-crawls/scenarios';
import { resourceKeyScenarios } from './resource-keys/scenarios';
import { delegateSigningKeyScenarios } from './delegate-signing-keys/scenarios';
import { messageSigningKeyScenarios } from './message-signing-keys/scenarios';
import { signInLogoScenarios } from './sign-in-logos/scenarios';
import { delegateAccessEventScenarios } from './delegate-access-events/scenarios';
import { delegateGitTicketScenarios } from './delegate-git-tickets/scenarios';
import { fabricOperationScenarios } from './fabric-operations/scenarios';
import { ciAssistantJobScenarios } from './ci-assistant-jobs/scenarios';
import { sandboxInstanceScenarios } from './sandbox-instances/scenarios';
import { sandboxScenarios } from './sandboxes/scenarios';
import { sandboxArchiveScenarios } from './sandbox-archives/scenarios';
import { sealedEnvelopeScenarios } from './sealed-envelopes/scenarios';
import { legacyEnvelopeScenarios } from './legacy-envelopes/scenarios';
import { agentRunOwnershipScenarios } from './agent-runs/ownership-scenarios';
import { advisoryLockScenarios } from './advisory-locks/scenarios';
import { agentTriggerFiringScenarios } from './agent-trigger-firings/scenarios';

import { pendingSigninScenarios } from './pending-signins/scenarios';
import { webhookSubscriptionScenarios } from './webhook-subscriptions/scenarios';
import { agentSweepScenarios } from './agents/sweep-scenarios';
import { agentRunSweepScenarios } from './agent-runs/sweep-scenarios';
export const SCENARIOS: Scenario<DataStore>[] = [
  ...sessionScenarios,
  ...identityScenarios,
  ...userPreferenceScenarios,
  ...settingScenarios,
  ...coachMarkScenarios,
  ...photoScenarios,
  ...notificationScenarios,
  ...artifactBulkJobScenarios,
  ...jiraSpaceTemplateScenarios,
  ...salesforceGrantScenarios,
  ...batchJobScenarios,
  ...batchJobScheduleScenarios,
  ...auditEventScenarios,
  ...eventLogScenarios,
  ...oidcConfigScenarios,
  ...llmModelScenarios,
  ...scheduleCalendarScenarios,
  ...orgAccessScenarios,
  ...usageScenarios,
  ...tokenLimitScenarios,
  ...agentScenarios,
  ...agentRunScenarios,
  ...agentUsageScenarios,
  ...agentOptimizationScenarios,
  ...agentDraftScenarios,
  ...connectorConfigScenarios,
  ...providerGrantScenarios,
  ...mcpServerScenarios,
  ...fileShareScenarios,
  ...mirthInstanceScenarios,
  ...adManagerInstanceScenarios,
  ...emailSanitizerScenarios,
  ...mailReviewScenarios,
  ...resourceGrantScenarios,
  ...chatScenarios,
  ...chatThreadScenarios,
  ...spaceScenarios,
  ...promptLibraryScenarios,
  ...projectScenarios,
  ...userMemoryScenarios,
  ...chatTaskScenarios,
  ...chatAgentScenarios,
  ...artifactScenarios,
  ...codeSpaceScenarios,
  ...codeTemplateScenarios,
  ...ciBlockScenarios,
  ...ciDeploymentScenarios,
  ...ciEnvironmentScenarios,
  ...ciHealthScenarios,
  ...ciPipelineScenarios,
  ...ciRepositoryScenarios,
  ...ciTargetScenarios,
  ...chatModelScenarios,
  ...actionableItemScenarios,
  ...firstRunScenarios,
  ...personContextScenarios,
  ...teamScenarios,
  ...loginScenarios,
  ...passwordLoginScenarios,
  ...projectInviteScenarios,
  ...accessRequestScenarios,
  ...roleScenarios,
  ...signInProviderScenarios,
  ...oauthConsentScenarios,
  ...deviceKeyRequestScenarios,
  ...cliSignInScenarios,
  ...briefingScenarios,
  ...codeMachineScenarios,
  ...personalAccountScenarios,
  ...activityLogScenarios,
  ...toolUsageScenarios,
  ...knowledgeChunkScenarios,
  ...pendingSigninScenarios,
  ...webhookSubscriptionScenarios,
  ...uploadSlotScenarios,
  ...fileTransferScenarios,
  ...uploadScenarios,
  ...chatTurnEngineScenarios,
  ...platformSettingScenarios,
  ...userKeyScenarios,
  ...queueScenarios,
  ...runTokenScenarios,
  ...toolScriptRunScenarios,
  ...reportScenarios,
  ...knowledgeReindexRunScenarios,
  ...oauthTokenScenarios,
  ...phiAccessScenarios,
  ...mailBulkJobScenarios,
  ...webexSentMessageScenarios,
  ...organizationAccountScenarios,
  ...toolSurfaceScenarios,
  ...contentWatchScenarios,
  ...sandboxFileScenarios,
  ...sandboxWorkspaceScenarios,
  ...sandboxSecretScenarios,
  ...sandboxServiceScenarios,
  ...codeServiceImageRuleScenarios,
  ...sandboxEnvSecretScenarios,
  ...sandboxCrawlScenarios,
  ...webexDirtyWindowScenarios,
  ...agentSweepScenarios,
  ...agentRunSweepScenarios,
  ...resourceKeyScenarios,
  ...delegateSigningKeyScenarios,
  ...messageSigningKeyScenarios,
  ...signInLogoScenarios,
  ...delegateAccessEventScenarios,
  ...delegateGitTicketScenarios,
  ...fabricOperationScenarios,
  ...ciAssistantJobScenarios,
  ...sandboxInstanceScenarios,
  ...sandboxScenarios,
  ...sandboxArchiveScenarios,
  ...sealedEnvelopeScenarios,
  ...legacyEnvelopeScenarios,
  ...agentRunOwnershipScenarios,
  ...advisoryLockScenarios,
  ...agentTriggerFiringScenarios,
];
