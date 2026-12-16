/**
 * why: the web app calling itself defaults to loopback on its own port, so a
 * bare `pnpm dev` works without configuration and a container needs nothing
 * beyond what the compose file already sets. The agents worker is told with
 * RENKEI_WEB_INTERNAL_URL.
 */

export function internalMcpEndpoint(): string {
  const configured = (process.env.RENKEI_WEB_INTERNAL_URL ?? '').trim().replace(/\/+$/, '');
  const base = configured || `http://127.0.0.1:${process.env.PORT ?? '3000'}`;
  return `${base}/api/mcp/mcp`;
}
