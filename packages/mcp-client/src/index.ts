/**
 * security: shared by the agents worker (runs) and the web app (chat turns)
 * so both go through every gate the app's own MCP endpoint applies.
 */

export {
  HttpMcpClient,
  parseSseBody,
  type HttpMcpClientOptions,
  type McpClient,
  type McpToolInfo,
  type McpToolResult,
  type WidgetKind,
} from './client';
export {
  ensureAgentRunnerClient,
  mintRunToken,
  revokeRunToken,
  type RunTokenApplication,
} from './token';
