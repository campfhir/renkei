/**
 * code_pipeline_secrets_confirm — the Save button of the pipeline-secrets
 * card (lib/mcp-widgets/src/secrets-request.ts), which a code project's
 * chat shows with code_pipeline_request_secrets. App-only: no model lists
 * or calls it (widgets.ts's APP_ONLY_META, widget-tools.ts's gate), so the
 * values it carries go from the card to the host and are never in a
 * transcript or a model's context. The work and its rules are
 * lib/code/pipeline-secrets.ts's.
 *
 * Registered beside the deployments tools, for someone with a Bitbucket or
 * GitHub connection (registry.ts).
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';
import { APP_ONLY_META, confirmGuard } from '../widgets';
import { MAX_REQUESTED_SECRETS, saveSecretsFromCard } from '@/lib/code/pipeline-secrets';

export const SECRETS_CONFIRM_TOOL = 'code_pipeline_secrets_confirm';

export function registerPipelineSecretsTools(server: McpServer, context: MCPToolContext): void {
  server.registerTool(
    SECRETS_CONFIRM_TOOL,
    {
      title: 'Code · Act — Save the pipeline secrets entered on the card',
      description:
        'Saves the secret values the person typed on the pipeline-secrets card to the code ' +
        'host, as secrets.' +
        confirmGuard('code_pipeline_request_secrets'),
      _meta: APP_ONLY_META,
      inputSchema: z.object({
        previewId: z.string().max(100).optional(),
        projectId: z.string().max(100),
        environment: z.string().max(200).optional(),
        secrets: z.record(z.string(), z.string().max(32_000)),
      }),
    },
    async ({ projectId, environment, secrets }) => {
      if (!context.subject) {
        return {
          content: [{ type: 'text' as const, text: 'This caller has no recorded identity.' }],
          isError: true as const,
        };
      }
      if (Object.keys(secrets).length > MAX_REQUESTED_SECRETS) {
        return {
          content: [
            { type: 'text' as const, text: `At most ${MAX_REQUESTED_SECRETS} secrets at once.` },
          ],
          isError: true as const,
        };
      }
      const saved = await saveSecretsFromCard({
        subject: context.subject,
        origin: context.origin ?? '',
        projectId,
        ...(environment ? { environment } : {}),
        secrets,
      });
      return saved.ok
        ? {
            content: [{ type: 'text' as const, text: saved.text }],
            ...(saved.saved.length === 0 ? { isError: true as const } : {}),
          }
        : { content: [{ type: 'text' as const, text: saved.error }], isError: true as const };
    }
  );
}
