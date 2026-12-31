# Remote MCP servers as connectors — design

Written alongside the change that built it. An admin lists remote MCP servers, and each one is a **connector of its own**: a person finds it by its name and icon among what they can connect, adds it, and switches it on in a chat like Jira or Confluence. MCP is how a server is reached, not what people look for. A server signs each person in itself, is reached on one credential the organization holds, or is open; what a person can do is whatever the server lists for the credential used. Renkei adds no authorization of its own and removes none.

## What the admin does

`/admin/mcp` (operators) keeps the list. A server is:

| Field                          | Meaning                                                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| name, **tool prefix** (`slug`) | What people and the model call it. Tools are named `<slug>__<tool>`; the capability key is `mcp-<slug>`. The prefix is fixed at creation — chats remember tools by it and switches name it. |
| URL, **transport**             | `https` (loopback `http` for a server beside Renkei in development). Streamable HTTP, or the legacy HTTP+SSE transport.                                                                     |
| **sign-in**                    | `oauth`: each person signs in at the server's own authorization server. `org`: everybody uses one credential the organization holds (below). `none`: an open server.                        |
| **icon**                       | A picture address (https), an uploaded file (PNG, SVG, WebP, JPEG, GIF, ICO or AVIF, 256 KB at most), or both.                                                                              |
| **context**                    | Free text, up to 4000 characters: what the server is for, the systems and vocabulary it covers. Searched by `find_tools` and shown to the model beside the matched tools.                   |
| client ID / secret, scopes     | Optional. Renkei registers itself automatically (below); fill these in only for a server that issued a client by hand. The secret is write-only and sealed with `TOKEN_ENCRYPTION_KEY`.     |
| enabled                        | The org-wide off switch for this server.                                                                                                                                                    |

**Check** answers three things, and runs by itself after every save of an offered server:

1. _Is it there?_ Discovery now (and registration where the server allows it) through the delegate: a wrong URL, an authorization server Renkei cannot register with, a client ID or secret still missing, or a server that turns out to need no sign-in.
2. _Does the credential work?_ The server is then asked for its tools with the credential people would reach it on: none for an open server, the organization's for a server on one. A wrong token or key, or a client the token endpoint refuses, shows here and not when the first person tries. A server each person signs in to is asked only where the admin checking is connected to it themselves; there is nobody else's token to use.
3. _Does it list tools?_ The answer says how many and names the first few. A server that lists none gives a chat nothing to find or call, so that is reported as a problem.

Nothing from a check is stored: it is the list at that moment, and a server may change what it lists whenever its API changes. Each person's own list is kept current separately ("Tools: listed live", below). Saving a different server origin, sign-in mode or client **ends everyone's connection** to it (a token issued by one server must never reach another); the form says so first.

### The organization's credential (`org`)

One credential for everybody who adds the server, of one of four kinds (`org_auth_kind`):

- `bearer`: a token, sent as `Authorization: Bearer …`;
- `header`: an API key, sent as typed in the header the admin names (`org_auth_header`);
- `oauth`: the tokens of a sign-in an admin completes once, from **Sign in for the organization** on the server's row (`/api/admin/mcp-servers/<id>/authorize`, the same authorization-code flow as a person's, committed with the delegate's `mcp/commit-org`).
- `client`: OAuth client credentials. Nobody signs in: the delegate asks the server's authorization server for a token with the client ID and secret the server issued for Renkei (the same fields a hand-issued client uses), keeps it like a sign-in's, and asks again when it runs out or the server answers 401. Nothing is stored ahead of time, so such a server is ready once the client ID, its secret and the token endpoint a check found are all there. A refused client removes nothing: it is the admin's ID or secret to correct.

It is **not a grant**. A grant is sealed under its owner's key and opens only while that person's key is delegated. This credential is sealed with the deployment key (`TOKEN_ENCRYPTION_KEY`), the key that seals every secret that is the organization's and nobody's in particular, and kept on the server's own row (`encrypted_org_credential`): it works whoever asks, no admin's own key is involved, any admin can replace or remove it, and nobody can read it back. Only the delegate opens it (`apps/worker-delegate/src/mcp-org.ts`); an OAuth sign-in is refreshed there when due and once more on a 401, behind the same lock a grant's refresh takes, and a sign-in the authorization server withdrew is removed so the admin page says to sign in again.

A credential belongs to one server held one way: it is dropped when the server moves to another origin, the sign-in mode or the kind of credential changes, or (for a sign-in) the OAuth client does. Every call a person makes on it is still logged and gated as that person; the server sees the organization.

### The icon

`icon_url` is a reference; an upload is kept in `mcp_server_icons` (its own table, so the server list read on every tools request does not carry the bytes) and its type is read from the bytes, never from what the browser says. `GET /api/mcp-servers/icon/<slug>` redirects to the reference where there is one and serves the upload otherwise (`?uploaded=1`: the upload only), with `nosniff` and a sandbox policy since an SVG is a document. `ConnectorIcon` tries the reference, then the upload, then a tile with the server's initial, so any surface that knows only a capability key (`mcp-<slug>`) draws the right picture.

## How a person adds and connects one

Each offered server is an entry in the person's connector catalog (`mcpServerEntries`, `lib/connectors/user-catalog.ts`) under its own name, with the first line of the admin's context as its summary, in the group "Set up by your organization". Offered means enabled, not switched off under `mcp-<slug>`, in the person's audience, and usable: a server on the organization's credential is held back until that credential is stored. **Add** puts a card of its own on `/preferences/connectors` (`mcp-server-card.tsx`).

A server is **taken up**, and only then are its tools the person's (`takenUp`, `@renkei/connector-mcp`): for `oauth`, when they hold its grant; for `org` and `none`, when they added it. So adding an open or organization server is not a layout preference, as it is for a built-in connector: removing it takes its tools away, and the person's connector selections feed the tool-surface version.

For a server that signs people in, **Connect** on the card is the MCP authorization flow:

1. `GET /api/mcp-servers/<id>/authorize` asks the delegate to `mcp/prepare` the server.
2. The delegate discovers the authorization server (the 401 challenge's `resource_metadata`, else the well-known documents; RFC 9728 / RFC 8414) and saves the endpoints on the row. With no client yet and a registration endpoint on offer it registers Renkei (RFC 7591) — as a public PKCE client when the server allows it, else with a secret it seals on the row. With no registration endpoint it answers `NEEDS_CLIENT` and the admin must enter a client ID.
3. The browser is redirected to the server's authorization endpoint (Authorization Code + PKCE S256, with the RFC 8707 `resource` indicator naming the MCP server). The state, verifier and subject sit on a `pending_oidc_signin` row, bound to the browser by the usual connect cookie.
4. The shared `/api/oauth/callback` recognises `mcp:<id>`, has the delegate exchange the code (`oauth/exchange`) and seal the tokens (`grant/commit`), lists the server's tools once, and returns the person to `/preferences/connectors`.

The grant is an ordinary `provider_grants` row under provider **`mcp:<server id>`**, keyed by the person (the flow carries no identity claim), so everything that is true of other grants is true here: sealed under the person's own key, held, refreshed and dialed only by the delegate, deleted on disconnect (which also revokes at the server where it offers revocation) and when the admin deletes the server.

An open server and one on the organization's credential have no Connect step: the card lists the tools the first time it is seen.

## Where the delegate comes in

Providers are a fixed table in `apps/worker-delegate/src/providers.ts`; an MCP server is data. `resolveProviderSpec` adds the dynamic case: `mcp:<id>` is built from that server's row — its **origin is the only place its token may go** (redirects re-checked, as for every provider), the token endpoint and client come from discovery, and `GenericOAuthAdapter` (`packages/provider-grants`) refreshes. A disabled or deleted server has no spec, so nothing of it is dialed. An open server's spec is `anonymous`: the proxy attaches no credential. A server on the organization's credential has a `shared` spec: the proxy attaches that credential in its header, for whichever person is asking.

Two limits are deliberate:

- The authorization server may be a different origin from the MCP server, and the MCP server names it — a remote party. Its endpoints must therefore be public https addresses (`assertPublicHttpsUrl`) unless they share the MCP server's own origin, which the admin registered and may be on a private network.
- Discovery and registration run in the delegate, not the web app, so the process that holds client secrets is the one that dials MCP servers, and a private-network server works.

`mcp/prepare` and `mcp/commit-org` are web-only (`WEB_ONLY_OPS`).

## Tools: listed live, found by name

What a server lists can differ per person, and registering tools performs no I/O (`registry.ts`), so each person's `tools/list` is cached in `mcp_user_tool_lists` and kept current two ways. Nothing awaits a network call on the tools request path.

- **Push, where the server supports it.** If the server advertises `tools.listChanged` at initialize, Renkei holds its notification stream (a GET on the Streamable HTTP endpoint, or the legacy SSE stream itself) and refreshes the list the moment `notifications/tools/list_changed` arrives (`lib/mcp-servers/watch.ts`, `watchToolListChanges` in the client). A watch is one long-lived request through the delegate per person and server in the web process, so it lasts only while wanted: started when the person connects or their tool surface is resolved, dropped after 30 idle minutes, on a sign-in failure, on disconnect, or when the server is disabled, moved or deleted, and reconnected with backoff when the stream drops. Each replica watches for itself; refreshing is idempotent.
- **Timer and on demand, otherwise.** A server that does not advertise the capability (or offers no stream) is not watched, and is not asked again for an hour. The fallback is the whole mechanism for it: refresh when the person connects, on **Refresh tools**, in the background when a cached list is over 15 minutes old, and after a call fails (a tool the server no longer lists is the usual cause).

Each cached tool is registered as `<slug>__<tool>` under the capability key `mcp-<slug>` (`lib/mcp-tools/mcp-servers`):

- the server's own JSON Schema is advertised as given and the **server validates the call** — Renkei does not compile schemas it did not write;
- a tool is an **act** unless the server marked `readOnlyHint: true` (the conservative reading every connector gets), so an org in read-only mode loses the rest, and chat asks permission before running one. Remote acts have no bespoke preview card (`previews/` draws cards for known tools), so they go through the permission ask;
- the call goes through the delegate as that person; a 401 reads "reconnect on the Connectors page".

Because `mcp-<slug>` is a capability key, the existing gates apply per server: the org's `disabledConnectors`, an audience (`connectorAudiences`), the person's hidden capabilities, read-only mode.

**In chat**, a server is a connector in the Tools dialog under its own name and icon, off until the chat (or its space, or the person's default) switches it on, exactly like a built-in connector. Once on, its tools are _discoverable_ and never offered up front: `find_tools` searches a server's name and its admin context as well as the tools' own words, so asking for "insurance claims" finds the server the admin described that way, and the result says what the server is for once per server. Matches become callable from the next reply and are recalled on later turns like any other discovery.

## Tables

`mcp_servers` (the registry; `slug` unique) and `mcp_user_tool_lists` (per person and server). Migration 159 also widens `pending_oidc_signin.provider` to 64 characters (`mcp:` + a uuid is 40). Both tables feed the tool-surface version, so a changed server or refreshed list retires cached handlers on every replica. Migration 205 adds the icon (`icon_url`, `icon_type`, `mcp_server_icons`) and the organization's credential (`org_auth_kind`, `org_auth_header`, `encrypted_org_credential`).

## Not done / follow-ups

- No per-server audience screen: `connectorAudiences` already accepts `mcp-<slug>` keys and the connectors page honours them, but the audience editor lists only catalog entries.
- A server's name is shown on the Connectors page and in the chat Tools dialog. The agent builder's tool picker, the usage page and the permissions list still show the tool prefix.
- Only tools are supported for now. A server's resources and prompts (and their own list-changed notices) are not surfaced; the client and watch are shaped so they can be added.
- Acts have no preview card. Cards are drawn per known tool; a generic card that merely prints arguments is exactly what `act-preview.ts` rules out.
- A registration is made for one redirect URI. If the deployment's public address changes, clear the client ID in the form (Remove the stored secret) and Check again to register afresh.
