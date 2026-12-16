/**
 * why: a registerTool proxy, like the capability and scope gates, rather
 * than a line in every handler. There are 200-odd tools across nine
 * namespaces, and instrumentation that must be remembered per tool will be
 * missing from the one that matters. Wrapping registration means a tool
 * cannot be added without being measured.
 *
 * security: recorded are which tool, who, when, how long, whether it
 * reported failure and, only on failure, a brief summary of the error text
 * (migration 037), so the caller has something to quote at a helpdesk.
 * Never recorded: arguments, or anything a successful call returned. Every
 * argument this server takes is content (the JQL someone searched, the
 * person they mailed, the document they opened), and the schema has nowhere
 * to put it (migration 032). The error summary is shown only to the caller
 * themselves on the usage API, because error text can quote inputs.
 *
 * invariant: recording never blocks the caller and never breaks a call. The
 * insert is fired without awaiting, because the measurement exists to find
 * latency rather than to add it, and a failure to write is swallowed: a
 * telemetry outage must not become a tool outage. The cost is losing a few
 * rows if the process dies mid-flight, the right trade for counts.
 */

import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/server';
import { actorFields, agentFields, describeActor, describeAgent, getDataStore } from '@renkei/db';
import { friendlyToolName } from '@renkei/agents';
import { logger } from '@/lib/logger';
import { connectorKeyForTool } from './tool-connector';

type RegisterToolArgs = Parameters<McpServer['registerTool']>;

/**
 * vendor: MCP handlers signal failure with `isError` on the result rather
 * than by throwing, so the ordinary failure path is read from the return
 * value. A throw is caught separately and re-thrown.
 */
function statusOf(result: unknown): 'ok' | 'error' {
  if (typeof result === 'object' && result !== null && 'isError' in result) {
    return result.isError === true ? 'error' : 'ok';
  }
  return 'ok';
}

const ERROR_SUMMARY_MAX = 500;

/** why: one schema-capped line, because error text is prose, not a payload. */
function briefly(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat ? flat.slice(0, ERROR_SUMMARY_MAX) : null;
}

/**
 * security: reads nothing unless isError is true, so a successful result
 * cannot reach the summary column even if this function is miswired. The
 * status check lives inside the extractor, not only at its call site.
 */
function errorSummaryOf(result: unknown): string | null {
  if (statusOf(result) !== 'error') return null;
  if (typeof result !== 'object' || result === null) return null;
  const { content }: { content?: unknown } = result;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue;
    const { type, text }: { type?: unknown; text?: unknown } = block;
    if (type === 'text' && typeof text === 'string') return briefly(text);
  }
  return null;
}

export interface UsageContext {
  /** invariant: the OIDC subject; usage is attributed deliberately (see migration 032). */
  subject: string | null;
  /**
   * invariant: the acting agent when the caller is an agent-runner token
   * (migration 086). The subject stays the owner's; this says which of their
   * agents made the call. Absent or null for a person's own calls.
   */
  agentId?: string | null;
}

function record(
  context: UsageContext,
  tool: string,
  status: 'ok' | 'error',
  startedAt: Date,
  endedAt: Date,
  errorSummary: string | null
): void {
  let pending: Promise<void>;
  try {
    pending = getDataStore().toolUsage.recordCall({
      id: randomUUID(),
      subject: context.subject,
      agentId: context.agentId ?? null,
      tool,
      connector: connectorKeyForTool(tool),
      status,
      startedAt,
      endedAt,
      durationMs: Math.max(0, endedAt.getTime() - startedAt.getTime()),
      // security: belt and braces with errorSummaryOf's own guard. A success
      // row writes NULL here no matter what the extractor returned.
      errorSummary: status === 'error' ? errorSummary : null,
    });
  } catch (error) {
    pending = Promise.reject(error);
  }
  void pending.catch(async (error: unknown) => {
    // why: debug, not warn: a busy server that cannot write telemetry would
    // otherwise flood the log with a problem nobody can act on per-call.
    logger.debug(
      "{caller}'s call to {tool} was not recorded in tool usage (telemetry only; the call itself stands): {error}",
      {
        component: 'mcp/usage',
        ...(await callerOf(context)),
        tool,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  });
}

async function callerOf(context: UsageContext) {
  // invariant: the shared, five-minute-cached lookups (docs/logging.md).
  // Neither throws.
  const actor = await describeActor(context.subject);
  const agent = context.agentId ? await describeAgent(context.agentId) : null;
  return {
    ...actorFields(actor),
    ...(agent ? agentFields(agent) : {}),
    caller: agent ? `bot "${agent.agentName}" of ${agent.owner.label}` : actor.label,
  };
}

/**
 * why: debug when it worked, because successful calls are the
 * highest-volume event here and nobody goes looking for one. A failed call
 * is what someone is looking for, so it speaks up at warn.
 *
 * why: the sentence carries the person's name and a readable tool title,
 * because a log a human reads should not require them to decode
 * `confluence_update_blogpost` or an OIDC subject. Both exact values ride
 * along in the metadata, so grepping for either still works.
 */
async function logToolCall(
  context: UsageContext,
  tool: string,
  config: { title?: unknown } | undefined,
  status: 'ok' | 'error',
  startedAt: Date,
  errorSummary: string | null
): Promise<void> {
  // invariant: nothing in here may affect the tool call it describes.
  // Resolving a name touches the database, and a log line is never worth
  // failing real work for.
  const title = typeof config?.title === 'string' ? config.title : null;
  const fields = {
    component: 'mcp/tools',
    ...(await callerOf(context)),
    toolLabel: friendlyToolName(tool, title),
    tool,
    durationMs: Date.now() - startedAt.getTime(),
  };
  if (status === 'error') {
    logger.warn('{caller} called {toolLabel}, which failed after {durationMs}ms: {error}', {
      ...fields,
      error: errorSummary ?? 'no detail',
    });
    return;
  }
  logger.debug('{caller} called {toolLabel}, which succeeded in {durationMs}ms', fields);
}

export function withUsageTracking(server: McpServer, context: UsageContext): McpServer {
  return new Proxy(server, {
    get(target, property, receiver) {
      if (property === 'registerTool') {
        return (...args: RegisterToolArgs) => {
          const [name, config, handler] = args;
          if (typeof handler !== 'function') return target.registerTool(...args);

          const timed = async (...handlerArgs: unknown[]) => {
            const startedAt = new Date();
            // vendor: the SDK types a tool handler as a union of result shapes,
            // so Parameters/ReturnType over it collapse to the wrong member and
            // a generic cannot infer across the union.
            //
            // why: the two assertions restate what the wrapper already
            // guarantees, same arguments in and same value out.
            // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
            const forwarded = handlerArgs as Parameters<typeof handler>;
            try {
              const result: unknown = await handler(...forwarded);
              const status = statusOf(result);
              record(context, name, status, startedAt, new Date(), errorSummaryOf(result));
              void logToolCall(
                context,
                name,
                config,
                status,
                startedAt,
                errorSummaryOf(result)
              ).catch(() => undefined);
              return result;
            } catch (error) {
              // why: a throw is a failure that still happened, and its
              // latency is the interesting kind, so it is recorded too.
              const summary = briefly(error instanceof Error ? error.message : String(error));
              record(context, name, 'error', startedAt, new Date(), summary);
              void logToolCall(context, name, config, 'error', startedAt, summary).catch(
                () => undefined
              );
              throw error;
            }
          };

          // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
          return target.registerTool(name, config, timed as typeof handler);
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
