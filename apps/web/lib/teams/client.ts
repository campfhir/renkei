/** The Teams screens' one way to call their routes: what came back, and whether it was a yes. */
export async function sendTeams(
  url: string,
  method: string,
  body?: unknown
): Promise<{ ok: boolean; body: unknown }> {
  try {
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer: unknown = await response.json().catch(() => null);
    return { ok: response.ok, body: answer };
  } catch {
    return { ok: false, body: null };
  }
}
