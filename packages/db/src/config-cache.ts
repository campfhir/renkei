/**
 * invariant: each package that caches what it reads of the organization's
 * configuration (@renkei/settings, @renkei/connector-config, @renkei/agent-llm)
 * names its own default (a minute). RENKEI_CONFIG_CACHE_TTL_MS overrides all of
 * them with a number of milliseconds. Anything else (unset, empty, negative,
 * not a number) keeps the default.
 *
 * why: the browser suite sets 0, so a switch a spec flips shows at once in
 * every server bundle. Read on each use, so a test can set it.
 */
export function configCacheTtlMs(defaultMs: number, env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.RENKEI_CONFIG_CACHE_TTL_MS?.trim();
  if (!raw) return defaultMs;
  const ms = Number(raw);
  return Number.isFinite(ms) && ms >= 0 ? ms : defaultMs;
}
