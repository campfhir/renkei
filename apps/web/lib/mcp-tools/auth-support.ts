/**
 * why: a local auth failure (a missing scope, an unresolved grant, no cloud id
 * on the connection) is returned as a Response, as a real reply from the
 * provider would be, and not thrown. A handler's existing `if (!response.ok)
 * return errText(await describeXFailure(response))` then keeps working with no
 * special case for never having reached the network. A thrown error or a `{ ok:
 * false, error }` shape would each need their own handling at every one of the
 * ~150 call sites this covers.
 */
export function authFailure(message: string, status = 400): Response {
  return new Response(JSON.stringify({ message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
