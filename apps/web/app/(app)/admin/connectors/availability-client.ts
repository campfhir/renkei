import { reportFetchFailure } from '@/lib/fetch-json';
/**
 * invariant: the route replaces the list, so a caller must send everything it
 * knows. The catalog list and each connector's own page both hold the whole
 * set.
 */
export async function saveDisabledConnectors(
  disabled: ReadonlySet<string>
): Promise<string | null> {
  try {
    const response = await fetch(`/api/admin/connector-availability`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ disabledConnectors: [...disabled] }),
    });
    if (response.ok) return null;
    const body: unknown = await response.json().catch(() => null);
    const message =
      typeof body === 'object' && body !== null && 'error' in body
        ? String(body.error)
        : 'Could not save';
    reportFetchFailure('PUT', '/api/admin/connector-availability', response.status, message);
    return message;
  } catch (error) {
    reportFetchFailure(
      'PUT',
      '/api/admin/connector-availability',
      0,
      'Could not reach the server',
      error
    );
    return 'Could not reach the server.';
  }
}
