# Sandbox connector — design

As-built. The sandbox connector gives an agent a per-caller scratch space —
stage a file, look at what's staged, hand it to another tool — for moving a
file between two connectors that have no way to reference each other
directly today.

## The problem this solves

Every other byte path in Renkei is stream-through by design (see the
upload-slot pattern in `apps/web/lib/mcp-tools/upload-slots.ts`): a read
either returns extracted text or a signed link the browser fetches, and a
write is bytes POSTed straight from an external client into the destination
connector's API, in one request, never touching disk. That works as long as
one side of a transfer already knows how to hand the other side a
reference — `jira_add_attachment` takes a `driveItem` or `outlookAttachment`
and pulls the bytes itself, server-to-server.

It breaks down for a source that only offers a download link (the
`fileshare_*` connector — org SMB/SFTP shares) feeding a destination that
only accepts staged upload bytes (`onbase_request_document_upload`). Neither
tool can call the other; something has to hold the bytes for a moment in
between. That's this connector.

## Why this is a bigger decision than it looks

Every existing connector treats "Renkei never holds file bytes at rest
outside a provider or a browser" as load-bearing. `connector-fileshares`
was deliberately narrowed (migration 062) away from an earlier design that
gave Renkei more of its own state and authorization surface than it needed.
The sandbox is, on purpose, the first exception to "never at rest" — so the
bar for containing it is the same bar those decisions were held to, not a
lower one:

- **Short, fixed lifetime.** Every staged file gets a TTL (24h) set at
  write time, enforced by the worker's own periodic sweep — not something a
  caller has to remember to clean up. `sandbox_delete_file` removes one
  early.
- **Hard quota, not just a per-file cap.** A per-(tenant, subject) byte
  quota and file-count ceiling (`packages/connector-sandbox/src/limits.ts`)
  bound how much any one caller can have staged at once, checked before any
  bytes move and enforced again while streaming — the same
  cap-while-reading discipline `serviceWriteFile` and the fileshare
  worker's `readBody` already use, so an oversized source is refused, never
  buffered in full first.
- **No cross-caller reads.** Every operation is scoped to
  `(tenantId, subject)`, the same discipline `upload_slots` and fileshare
  connections already keep.
- **Isolated like the credential-holding workers.** `apps/worker-sandbox`
  is its own image, its own Docker volume, no published ports, reached only
  over the internal compose network with a bearer key — the same shape as
  `worker-fileshares` (decrypts credentials) and `worker-onbase` (dials a
  tenant's private network). This one holds bytes instead of credentials,
  but the isolation reasoning is identical: one process, one kind of
  sensitive state, nothing else in the fleet touches it.
- **Not knowledge-indexed.** Staged files are transient working state, not
  a source of truth — same as `connector-fileshares`/`connector-onbase`.
- **Curated verbs, not a shell.** Every sandbox_* tool is one named,
  bounded thing the worker does itself (download this URL, read back what's
  staged, forward these bytes into that upload slot, click the element
  with this ref) — never an arbitrary command, and never a script or a
  selector the model wrote. Filenames are display labels only; storage
  paths are always built from a UUID tenant id, a hashed subject, and a
  UUID file id, never from caller-supplied text
  (`apps/worker-sandbox/src/disk.ts`).

## `sandbox_download_url` and the egress guard

The one operation that reaches outside the process. It fetches an
`https://` URL **on the worker**, so the model never generates or sees the
bytes, through the SSRF guard in
`packages/connector-sandbox/src/egress-guard.ts` — scheme allow-list, the
`localhost` family, every private/reserved IPv4/IPv6 range including the
cloud-metadata address, checked on the literal host and on every DNS
answer (a name that does not resolve is refused, not left for the request
to try) — and through `guardedFetch` (`guarded-fetch.ts`), which is the
part a plain `fetch` after the check could never be: redirects are
followed by hand, at most five hops, every `Location` run through the
same guard (so an `http://` downgrade or a hop into a private range is
refused), and each hop is **dialled at the very address its resolution
verified**, with the TLS server name and the `Host` header kept as the
original hostname — the same pinning the browser's egress proxy does for
Chromium — so there is no second lookup for a DNS-rebinding answer to land
on. `apps/web/lib/safe-fetch.ts` (tenant-configured OIDC discovery and
token endpoints) keeps its own copy of the structural checks and shares
the resolution and the request, so the two guards cannot drift on what
matters.

## `sandbox_fetch_page` — reading a URL without the browser

Most of what an agent wants from a URL is its text, and most pages give
it up to a plain GET: a public status page, a vendor's documentation, a
PDF linked from a wiki. The browser is the wrong tool for that — a
session, a rendered page, a snapshot with element refs — and staging the
bytes with `sandbox_download_url` then reading them back is two calls
and a file in the quota for something that was only passing through.
`sandbox_fetch_page` is the one-call read: the worker fetches the URL
exactly as `sandbox_download_url` does (same `assertPublicHttpsUrl`,
same byte cap), the web app reads the bytes back, turns them into text,
and deletes the staged file before answering, so nothing of the page is
at rest afterwards.

The text is `pageToText` (`packages/connector-sandbox/src/page-text.ts`),
pure string work over the HTML rather than a DOM: the `<title>`; the
largest `<main>` / `<article>` / `role="main"` region when the page marks
one with real text in it, else the body with its `<nav>`, `<header>`,
`<footer>` and `<aside>` dropped; headings as `#` lines, list items as
`-` lines, table cells joined by `|`, quotes as `>` lines, `<pre>` kept
verbatim, images as their alt text, and every http(s) link written as
`text (absolute URL)` so the model can follow one with another call —
`javascript:` and fragment links are just their text. Scripts, styles,
templates, SVG, iframes and comments never reach the output. The result
is capped (default 20k characters, at most 80k) and says when it was
cut. Anything that is not HTML goes through `@renkei/document-text`
(PDF, Word, Excel, PowerPoint) or is returned as text when it is one;
an unreadable format is refused with a pointer at `sandbox_download_url`.

## `sandbox_render_document` — authoring, not fetching

The other two staging tools bring in bytes that already exist somewhere
else; this one is the odd source, because the "somewhere else" is the
model's own writing. An agent that wants to hand a Word document, a slide
deck, a PDF or a workbook to a connector — file Jira findings as a
`.pptx` in a SharePoint library, say — has no bytes to fetch: it has to
author them. `chat_write_file` (`apps/web/lib/chat/file-tools.ts`) already
does exactly this for the interactive chat, in-process, because a chat
tool can attach its result to the chat directly. An org agent has no such
side door — everything it produces has to be a normal MCP tool result —
so `sandbox_render_document` is the same rendering
(`@renkei/document-render`: Markdown → `.docx`/`.pdf`/`.pptx` headings as
slides, CSV/JSON/Markdown tables → `.xlsx`; every other extension kept as
the text written) with the result staged here instead of attached there.
From here it is exactly the `sandbox_fetch_from_fileshare` story again:
request an upload endpoint from the destination connector, then
`sandbox_send_to_upload` moves the staged bytes into place. The content
argument is text either way — Markdown, CSV, JSON — never base64, so this
does not reopen the no-bytes-as-arguments rule; it is what makes the rule
possible for authored documents at all.

What the renderer makes is deliberately plain: headings, paragraphs,
lists, tables, code, a heading per slide. A document richer than that — a
picture or a chart placed in it, a particular layout, a template filled
in — and above all an **existing file updated in place** (a workbook
pulled from a share with its formatting and formulas kept, a deck with
one slide changed) are not the renderer's to do; they are
`sandbox_run_python`'s, with the document libraries the image carries
(see "`sandbox_run_python`" below): fonts, sizes and colours, alignment,
text boxes placed at exact positions on a slide, slide backgrounds and
themes, cell fills, borders and number formats, headers and footers,
native charts. The descriptions steer, not merely mention: where scripts
are on, `sandbox_render_document` and `chat_write_file` call themselves
the road for a **simple, text-only document in the default look** and
send everything else to `sandbox_run_python`, whose own description
names the toolkit and says to prefer it; the chat's system prompt says
the same (`request-builder.ts`, `pythonAllowed`). The tool keeps its
name — `chat_write_file` is what people's stored permission rules and
the e2e specs call it — and the simple case keeps its cheap, deterministic
renderer; the steering is in the words. The chat side of the same road is
`chat_attach_to_sandbox` / `chat_attach_from_sandbox` (`docs/chat.md`).

### Pictures: `chat_generate_image`, not bytes from a chat model

No chat model writes image bytes as a tool argument, here or anywhere. A
picture comes from an **image generation model**: an `llm_model_configs`
row whose **API surface** is an image one (`settings.apiSurface`):

- `images` — the OpenAI Images API (`gpt-image-1`, `gpt-image-2`, or an
  Azure deployment of one): `POST {base}/images/generations` with `size`,
  `quality`, `output_format`, `background`.
- `flux` — Black Forest Labs' FLUX models on Azure AI Foundry's native
  provider route, which every FLUX model has (FLUX.2 included): the base URL is
  the model's own provider endpoint
  (`https://{resource}.api.cognitive.microsoft.com/providers/blackforestlabs/v1/flux-2-flex`
  or the `.services.ai.azure.com` host, api-version `preview`; the path is
  `flux-2-pro` or `flux-2-flex`). The body carries `width`/`height` instead of
  `size`, `num_images: 1` and `output_format`; quality/background are not
  sent. An edit sends the picture as base64 `input_image`. FLUX.1 Kontext Pro
  and 1.1 Pro use other native paths (Kontext takes `aspect_ratio`, not
  pixels) and also answer on the OpenAI-compatible route
  (`/openai/v1/images/generations`); there they are an `images` row, like
  gpt-image — use that for them.

A `flux` row whose base URL is Black Forest Labs' own host
(`https://api.bfl.ai/v1/flux-2-flex`) speaks BFL's asynchronous API: `x-key`
auth, a body without `model`/`num_images`, then polling the returned
`polling_url` (credentials only to the endpoint's origin or a `bfl.ai` host)
until `Ready` and downloading `result.sample`. `Request/Content Moderated` is
read as the safety system saying no. The submit's `cost`, `input_mp` and
`output_mp` come back on the result (`GeneratedImage.cost`). Advanced knobs
(`steps`, `guidance`, `safetyTolerance`, `promptUpsampling`) are read from the
row's `settings.fluxOptions` and sent only inside BFL's documented ranges.

Both answer base64 (`b64_json`), or a `url` the client downloads (public https only, no redirects, no credentials, size-capped) — the native route adds a `seed` and reports
tokens as `prompt_tokens`/`completion_tokens`, which is read as input/output —
and a moderation block comes back as a 400 whose message mentions content
moderation, read as the safety system saying no rather than a bad request (so
it is not retried at other sizes). `generateImage` in `@renkei/agent-llm`
speaks either, with the OpenAI chat adapter's credential-header rules. The
media type is taken from the returned bytes, not from the format asked
for, and the tool saves under
the extension of what actually came back. Adding another vendor is a new
surface in `IMAGE_SURFACES` and a branch in `requestFor`.

Such a row is never a chat model: the shared predicates (`chatModelsOnly` /
`imageModelsOnly`) keep it out of the chat picker, the org default, an
agent's override and `resolveAgentLlm`, and it can never be saved as the
default.

Chats whose org has an enabled image row are offered `chat_generate_image`;
org agents get `sandbox_generate_image` (below). How the chat's behaves:

- **The prompt is the person's own message, word for word.** The tool takes
  no prompt: the turn hands it the user's message (`LocalToolContext.userPrompt`,
  from `latestUserPrompt`), so what is drawn is what was asked. A message
  over 32,000 characters is refused, never clipped. The chat model chooses
  only the file's name, the shape and — for a follow-up — the source picture.
  A `prompt` the chat model passes is ignored.
- **The one picture the chat model may describe itself is an illustration
  for a document.** When the person asked for a document — a brief with a
  cover, a deck with a picture on a slide — their message is no prompt for
  the picture, so the chat model describes it in `illustration` and the
  tool draws from that instead; the result says the picture was drawn from
  the model's own description, not the person's words, and tells it to say
  so. The description of the input is emphatic that this is only for a
  picture going into a document, never for a picture the person asked for.
  From the chat the picture goes into the document by way of the sandbox:
  `chat_attach_to_sandbox` stages it by its filename (the model has no
  attachment id for a file it made moments ago), `sandbox_run_python`
  places it (python-docx, python-pptx, reportlab), and
  `chat_attach_from_sandbox` brings the document back under the chat's
  Artifacts.
- **Follow-ups build on the earlier picture.** The tool does not see earlier
  turns, but the chat model does: when the person's message refers to a
  picture already in the chat ("make it bluer", "same bear, but in
  winter") it sets `sourceImage` to that file's name, or `last` for the most
  recent picture a tool drew. The tool finds it among this chat's own PNG and
  JPEG files (`pickSourceImage`; the person's uploads count too), reads it back
  and rebuilds it through the same validators, and sends it with the person's
  unchanged message to the image model's EDIT endpoint — OpenAI's
  `/images/edits` (multipart, `image`), or `input_image` (base64) for FLUX.
  A name that is not there is answered with the names that are, so the chat
  model can correct itself; a model that cannot edit is told to call again
  without `sourceImage`. With no `sourceImage` a new picture is drawn. The
  result follows the source picture's size unless `size` or `aspectRatio`
  says otherwise.
- **The chat model picks the shape**: `size` as pixels (`1792x1024`) or
  `aspectRatio` (`16:9`, turned into about a megapixel of multiples of 16).
  A size the image model rejects (`invalid_request`) is retried at the
  nearest standard size (`1024x1024`, `1024x1536`, `1536x1024`), then — for
  the OpenAI surface — left to the model (`auto`); the result tells the
  model the size actually drawn. Other failures are not retried.
- **Which image model**: the person's saved preference
  (`user_preferences` key `image`, `modelId`) while the org still offers it,
  else the org's first by name. The chat model cannot override it. Preferences
  shows the picker whenever the org has at least one image model.
- **Where it shows up**: inline in the thread, in the call that drew it —
  never folded away with the other tool calls. The call is its own segment
  kind (`image`): an outline of the requested aspect ratio while it is drawn
  or waiting on permission, the picture when done (the file the call kept,
  found by the tool_results row that carried it), the reason when it failed.
  It has its own icon.
- **Size limits**: a generated image may be up to 25 MB (the chat's artifact
  limit); a PDF stays at 1 MiB.
- **Usage**: every picture kept is counted in `image_usage` (migration 132),
  content-free like the voice ledger: the file's bytes, its pixel size, and
  the tokens the provider billed when it said (gpt-image does; FLUX reports
  none). My usage and Organization usage show an Images card (pictures, space
  in KB/MB/GB, tokens), and the org page ranks who has the most. The tokens
  are a surface of their own — an Images row in "Tokens by surface", included
  in the org headline total — and a pink **Images segment in the Tokens chart**
  beside chat, chat spaces, code spaces and agents, by the hour for a
  one-day window and by the day, week or month otherwise; its tooltip adds how
  many pictures and how many bytes. (There is no separate Images chart or
  switch. A model that bills no tokens, like FLUX, draws no segment, though its
  pictures still count on the card.) Pruned with the other ledgers under the
  usage retention.

What comes back is still untrusted bytes from a remote service, so it goes
through `@renkei/document-render`'s validators (`src/binary/`) and is kept
only as **rebuilt** output, never as given:

- **PNG and JPEG are rebuilt, not cleaned.** Each is parsed against an
  allowlist of the structures that describe pixels (PNG chunks; JPEG
  tables, frame and scan data) and written out again from those alone.
  EXIF/XMP/ICC, text chunks, APNG frames, comments, unknown markers and
  trailing bytes cannot survive, so a payload parked beside the pixels (or
  a polyglot) is gone by construction. PNG pixel data is inflated under a
  size bound (decompression bombs refused) and re-deflated by our own zlib.
- The extension names the format and the matching validator must accept the
  bytes, so a `.png` that is really HTML or a JPEG is refused. At most 25 MB
  for an image, 16384 px a side, 50 MP, and 96 MiB of raw pixels once inflated.
- The validators also cover TIFF (rewritten from its strip tags only) and
  PDF (refused if it carries scripts, auto-run/launch/URI/submit actions,
  embedded files, forms, encryption, object streams or the JBIG2/JPX
  decoders). No tool produces those today; they stand ready for any caller
  that must accept such bytes.

The drawing itself — the size ladder, the rebuild, the failure in words
the model can act on — is `apps/web/lib/image/draw.ts`, shared by both
image tools; what each tool decides for itself is the prompt and where
the picture goes.

### `sandbox_generate_image` — a picture for an org agent, staged

An org agent has no person's message to draw from, and nowhere but the
scratch space to put a picture, so its tool differs from the chat's in
exactly those two ways: the **prompt is the agent's own**, written for
the document it is making (the result says "drawn from your prompt"),
and the rebuilt PNG or JPEG is **staged** (`source: image`) rather than
attached — from where `sandbox_run_python` places it in a document and
`sandbox_send_to_upload` moves it anywhere a `*_request_*_upload` tool
reaches. The shape, quality, background and size fallback are the chat
tool's; `sourceFileId` names a staged PNG or JPEG to build on (read back
and rebuilt first), the chat's `sourceImage` by another road. The image
model is the caller's saved preference while the org offers it, else
the org's first by name; every picture kept is counted in `image_usage`
against the caller. Registered under `registerSandboxTools` only where
the organization has an enabled image model (`sandboxImageModels`,
`apps/web/lib/mcp-tools/sandbox/images.ts`) — closed, never open — and
an act tool, so an agent's approval policy applies to spending.

## `sandbox_render_chart` — a chart from Mermaid text

The third authored source, beside `sandbox_render_document`: a chart or
a diagram. A bar or line chart, a pie, a Gantt plan, a flowchart, a
sequence diagram, a mind map, a timeline — every one of these is Mermaid
text the model can write, and Mermaid draws it. What Mermaid needs to do
that is a real DOM and real font metrics, which nothing in Node has, so
the worker draws it in its own headless Chromium — the binary the
`sandbox_browser_*` tools already bake into the image — and answers a
PNG (default; `scale` 1–4 device pixels per CSS pixel), an SVG (as
Mermaid drew it, pinned to its own size, with an XML declaration), or a
one-page PDF the chart's own size (`apps/worker-sandbox/src/charts.ts`).
The request vocabulary — source bounded at 50k characters, `format`,
`theme`, `background` (transparent or a hex color; a PDF is always
painted), `scale` — is the pure `parseChartRequest` in
`packages/connector-sandbox/src/charts.ts`, so both tools and the worker
refuse a bad request the same way. A diagram Mermaid cannot parse is
refused with Mermaid's own message — the line, a caret, the expected
tokens — so the model corrects the text and calls again.

What keeps this narrower than the browser: the chart page has **no
network at all**. The page is authored by the worker (`setContent`),
Mermaid's bundle is injected from the worker's own dependencies, the
context is created offline and a catch-all route aborts anything the
page could still name (an image in a label, a font a theme asks for), so
there is nothing for an egress proxy to guard. Mermaid runs at its
`strict` security level (HTML in labels sanitized, scripts and click
bindings dropped). One browser is launched on the first chart and closed
after five idle minutes; each render gets a context of its own, closed
when the bytes are in hand; at most two renders run at once and one past
thirty seconds is abandoned; a drawing wider or taller than 8000 px is
refused rather than rasterized. All of it is behind the organization's
**Charts** switch (Settings → Sandbox; migration 152 moved these switches
out of the environment), read per request by the worker and by the web
app (to register the tools), and behind the worker having the Mermaid
bundle at all, which it reports on `/health` — independent of the
browser switch, since an organization may want charts without agents
browsing the web, or the reverse.

Two verbs on the worker, one render behind both: `charts/stage` keeps
the bytes as a scratch-space file for `sandbox_render_chart` (under the
same quota, cap and TTL as any other staged file, checked before the
chart is drawn), and `charts/render` answers the bytes themselves for the
chat's own `chat_write_chart` (`apps/web/lib/chat/chart-tools.ts`), which
attaches them to the chat through `_meta.renkeiDocuments` exactly as
`chat_write_file` does — the chart lands under the chat's Artifacts, and
the model is told to describe it rather than read it back.

## `sandbox_send_to_upload` and slot ownership

Completing a `*_request_*_upload` normally requires the slot's opaque
bearer token, presented by whatever out-of-band client (curl, a browser)
POSTs the bytes — because that request carries no Renkei session of its
own. `sandbox_send_to_upload` is different: it's an MCP tool call, already
running inside an authenticated session for the same caller who could have
minted the slot in the first place. So it claims the slot by **ownership**
instead — `(tenantId, subject)` matching the slot's own row, the same
identity `check_file_upload`'s status lookup already trusts — rather than
by token. The upload id alone is deliberately non-secret (see
`upload-slots.ts`'s own comment) and must never authorize an action by
itself, which is why this claim additionally requires the caller's own
subject to match. `claimPendingUploadSlotByOwner`
(`apps/web/lib/mcp-tools/upload-slots.ts`) and the shared
`completeUploadSlot`/`finalizeUploadSlot` helpers
(`apps/web/lib/upload-executors.ts`) are what both this tool and
`/api/upload/[slotId]`'s POST route now share, so there is one finish path
instead of two copies of the same status update.

## The browser (`sandbox_browser_*`)

The second thing the sandbox holds for an agent, after staged bytes: a
headless browser, for the pages no Renkei connector reaches — a vendor
portal, a public status page, a form that only exists on the web. It is
the same shape as the file tools applied to a page: every verb is one
named, bounded thing the worker does itself, and the model never hands
over a selector, a script, or a byte.

**Where it runs.** Inside `apps/worker-sandbox`, alongside the scratch
disk (`src/browser.ts`). A browser is a large, network-reaching process;
the sandbox worker is already the container that holds nothing but an
agent's own transient working state, reachable only over the internal
network with a bearer key, on its own image — so it gets that container
too, and its screenshots land in the same scratch space under the same
TTL and quota. The image (the `sandbox` target in `docker/Dockerfile`, now
Debian-based for glibc) bakes in the exact Chromium headless shell the
pinned `playwright-core` was tested with (`playwright-core install
--with-deps --only-shell chromium`), so nothing is downloaded at container
start. The organization's **Browser** switch (Settings → Sandbox) is what
the worker checks per request and the web app checks to register the
tools; the browser launches lazily, on the first navigate. Off means no
browser — closed, never open.

**How a page reaches the model.** A _snapshot_, not HTML: the worker walks
the live DOM (`src/browser-page-script.ts`, run inside the page) and
reports the headings, text, images and landmarks a person would see, plus
every interactive element — links, buttons, form controls, ARIA widgets,
editable regions — with a short ref (`e12`) stamped onto the element as
`data-renkei-ref`. Rendering into text is pure and shared
(`packages/connector-sandbox/src/browser.ts`), bounded by a caller-chosen
`maxChars` (default 20k, ceiling 80k) and a node ceiling, and says when
it was cut. Password values are masked. Every action answers with a
fresh snapshot of wherever the page ended up (a navigation, a popup, a
menu), so the usual loop is navigate → act by ref → act by ref, with
`sandbox_browser_snapshot` only for re-reading.

**Acting by ref, never by selector.** A ref is validated to the
`e<digits>` shape before it goes anywhere near a locator, and a ref no
element carries is refused with "take a new snapshot" — refs die with the
page they were minted on. Typed text is bounded (10k), select values are
labels or values, key names are a strict token. Nothing the model writes
is ever evaluated in the page.

**Several steps in one call.** Every verb is one `BrowserStep`
(`packages/connector-sandbox/src/browser.ts` — navigate, click, type,
select, press, scroll, wait, back), parsed and bounded there and executed
by one `perform` in the worker. `sandbox_browser_run` takes an ordered
list of them (at most 20, with at most 20s of explicit waiting so a run
fits inside one tool call) and executes them in one round trip: fill
three fields, select an option, scroll, click submit, wait for the
confirmation text. A step that may move the page waits for it to load
before the next step; a popup a step opens becomes the page the rest of
the run works on. The run stops at the first failing step and answers
with how many completed, which step failed and why, and the page it ended
on — a partial run is something the model can continue from, not a
mystery. Since refs come from the snapshot the model already holds, a run
is for working _one_ page; actions on the page a link or submit leads to
belong in the next call, whose snapshot has that page's refs. `wait` is
either a bounded pause (≤10s) or "until this text is visible" (≤10s),
which is how a run survives a slow form submission without a round trip
to poll.

**Egress — the part that matters most.** Chromium is launched with **no
direct network access**: every connection it makes goes through a
loopback egress proxy inside the worker (`src/browser-proxy.ts`) that
resolves the host itself, refuses the localhost family and every
private/reserved range with the same `isBlockedIP` the download guard
uses, and then dials _the very address it verified_. That covers what a
tool-argument check never could — sub-resources, redirects, websockets,
`<img src="http://169.254.169.254/...">` — and it closes the DNS-rebinding
window the resolve-then-fetch pattern documents as residual, because there
is no second lookup for a rebinding answer to land on. Chromium's implicit
proxy bypass for loopback is switched off (`<-loopback>`), so
`http://127.0.0.1` from inside a page reaches the proxy and is refused
there; ports other than 80/443 below 1024 are refused outright. On top of
that, top-level navigation is https-only and pre-checked with
`assertPublicHttpsUrl`, so a blocked URL is refused with a clear message
before the browser is involved; a refused in-page navigation lands on
Chromium's error page, which the worker reports as "refused or
unreachable" rather than reading. Non-http(s) URLs are never navigable.

**Sessions.** One browser context per `(tenantId, subject)` — cookies,
storage and tabs never cross callers, the same scoping as their staged
files — created on the first navigate and closed after ten idle minutes
(`BROWSER_SESSION_IDLE_MS`) or on `sandbox_browser_close`; at most eight
at once (`BROWSER_MAX_SESSIONS`), least-recently-used evicted beyond that;
the browser process itself exits once no session remains. Calls on one
session are serialized so two tool calls racing for the same page cannot
interleave. Downloads are refused, service workers blocked, and a popup a
click opens becomes the page the next snapshot reads. When a session is
gone, the refusal says _why_ — idle, evicted, closed, or "the browser
process exited unexpectedly (it may have run out of memory on the last
page)" — and points at a `sandbox_browser_run` whose first step is
navigate, so the actions follow in the same call. A crashed page is
reported as such rather than read as blank. The worker logs unhandled
rejections instead of dying of them, and logs an uncaught exception
before exiting, so a restart is never silent.

**Across replicas and restarts.** After every verb the worker writes what
a session is once its process is gone — the context's storage state
(cookies, local storage), the page's URL, and the ref signatures of the
last snapshot — to the shared data disk (`<SANDBOX_DATA_DIR>/browser-state`,
`src/browser-state.ts`), sealed with AES-GCM under a key HKDF-derived from
the worker's env-secrets key and the caller's identity, so one caller's
file opens for no other and nothing opens without the deployment's key.
A call that lands where no session is held — another replica behind the
same name, or the same worker after a restart or an idle close — reads
it back: the new context starts with the cookies, a verb that needs a
page reopens the saved URL (a navigate just goes where it is told, with
the cookies), and a click by a ref from the last snapshot still finds its
element by signature. A live DOM is not portable and is not pretended to
be: the page is opened as it loads now. The saved copy is also what
decides whether a session a replica still holds in memory is current:
each write carries the writer's id, and a replica whose caller has since
been answered elsewhere finds another id in the file, drops its own
context and reopens from the file — otherwise two replicas behind one
name each keep serving the page they have, and the caller's calls land
on either (a fill by a ref the last snapshot showed as a text box hits a
link of the page before). The file lives a day, is dropped
by `sandbox_browser_close`, and is never written without the key (then
sessions are one process's memory, and the worker says so at boot).
Deliberately not saved: the secret values a session typed — a resumed
session does not mask a value typed before the resume — and unlocked
browser secrets, which stay in the replica that unlocked them.

**Pages that keep rendering.** Real sites are single-page apps: the
network goes quiet before the app has painted, analytics beacons keep it
from ever going quiet, and a framework re-creates DOM nodes on every
render. Three things keep a snapshot honest and a ref usable against
that:

- after every load, the worker waits for `load` and `networkidle`
  (bounded), then samples the element count until four samples a quarter
  second apart agree — a one-second quiet window that outlasts an app
  bootstrapping a beat after `load` — within a five-second budget;
- a walk that comes back thin (fewer than eight items on a real URL) is
  taken as "not painted yet": one more beat, one more walk, and the thin
  result stands only if it holds;
- a ref whose attribute vanished with a re-created node is _recovered_:
  every snapshot the model receives records each ref's signature (role,
  accessible name, link target, and which of its look-alikes it was);
  when a ref's attribute is gone, the worker walks again under a probe
  attribute, finds the element with the same signature, re-stamps it with
  the model's ref, and proceeds. The model's numbering stays valid for
  everything it can still find; only a truly gone element is refused
  with "take a new snapshot".

A link marked for a new tab (`target="_blank"`) is followed in the same
tab: the flow has one page, and a popup that is blocked or slow to appear
would otherwise leave the model looking at an unchanged snapshot.

**Secrets — logins the browser may type but the model may never see.**
The one thing a real portal needs that nothing above provides is a
credential, and a credential handed to a model as tool text is a
credential in a transcript, a log, and every prompt after. So secrets go
around the model entirely:

- _Supplied in the Renkei UI, never over MCP._ The "Browser secrets" card
  on the connectors page (`apps/web/app/(app)/preferences/connectors/sandbox-secrets.tsx`,
  routes under `/api/sandbox/secrets`) is where a person
  adds, unlocks, locks and revokes them, with their own session. The MCP
  surface can list secrets (`sandbox_browser_list_secrets`: name, field
  names, hosts, lock state — never a value) and type one
  (`sandbox_browser_type` with `secret: {name, field}` instead of `text`,
  as a single verb or a run step). It cannot create, unlock or read one.
- _Sealed under their own key, not the deployment's._ Every other
  credential Renkei holds is under `TOKEN_ENCRYPTION_KEY`. A browser
  secret is sealed (AES-256-GCM, `sbx1.` envelope) under a key derived by
  scrypt from a passphrase — one Renkei **generates** (five groups of five
  unambiguous characters, ~124 bits; a person may choose their own, 12+
  characters) and shows exactly once, and does not store. The row in
  `sandbox_secrets` (migration 090) carries the sealed blob plus the
  non-secret half (name, field names, hosts, expiry); the table plus every
  Renkei key yields nothing.
- _Unlocked for a window, in the worker._ Unlocking sends the passphrase
  to `apps/worker-sandbox` for the length of one request; the worker
  derives the key and proves it opens the blob (GCM's tag refuses a wrong
  passphrase before anything is held). `SecretVault` (`src/secret-vault.ts`)
  then holds the derived key until the window closes — 8 hours by
  default, 24 at most — or the person locks it. Where it holds it depends
  on the deployment. With an env-secrets key (`SANDBOX_ENV_SECRETS_KEY`,
  else `TOKEN_ENCRYPTION_KEY`) the held key goes to the shared data disk
  (`<SANDBOX_DATA_DIR>/secret-keys`, `src/secret-key-store.ts`), sealed
  with AES-GCM under a key HKDF-derived from that env-secrets key and the
  secret's owner and id, and is read back on every use — so every sandbox
  replica can type the secret, a restart does not lock it, and a lock on
  any replica deletes the file and locks all. That is a deliberate
  widening of the original "memory only" rule: for the window, the
  deployment's key plus the disk opens the secret (never the passphrase
  and never a value; only the derived key is written). Without an
  env-secrets key the vault is this process's memory and a restart locks
  everything, as before. Either way the UI asks the worker for lock state
  rather than a column. The secret itself expires (30 days by default, 90
  at most) and is swept like a staged file.
- _Scoped to hosts._ A secret names 1–8 hostnames (`portal.vendor.com`,
  `*.vendor.com`) it may be typed on, required at creation. The worker
  resolves a type step's reference against the page's **current** host
  (`src/secrets.ts`) and refuses otherwise — so a task that wandered, or
  was steered, onto another site cannot spend the credential there.
- _Never readable back._ The control the worker filled is stamped
  `data-renkei-secret`, and the walk masks its value like a password
  field's. Every typed value is also remembered for the session and
  scrubbed (`scrubSecretValues`, URL-encoded form included) from every
  snapshot, URL, title and error message the model receives — so a site
  that echoes a username, or a form that put the value in the query
  string, does not become the channel that reveals it. What the site
  itself does with a credential it was given is, of course, the site's.
- _Auditable._ Creating, unlocking, locking and revoking each record an
  audit event (`sandbox.secret.*`); `last_used_at` records the last time
  the browser typed it.

**What it deliberately is not.** Not a headed or remote-controlled
browser, not a way to run JavaScript, not a file-download path (that is
`sandbox_download_url`, byte-capped and quota'd), and not a vault the
model can open — the tool descriptions tell the model never to type a
credential as text, to use a stored secret, and to ask the person when
none exists or it is locked.

## Web crawls (`sandbox_browser_crawl`, `sandbox_crawl_*`)

Reading many pages of one site with the browser verbs costs a call per
page, and for an agent a _staged_ call per page — navigation is an act,
and stays one, because a page an agent loads can carry what it read out
in its URL. A crawl keeps that guarantee while making the approval one
decision instead of dozens: one staged `sandbox_browser_crawl` names a
**scope**, and the worker reads every page inside it in the background.

**The scope is the approval** (`@renkei/connector-sandbox`, `crawl.ts`):
one `https` origin; the pages named outright (`urls`, a `template` with
one `{value}` expanded over `values` — each value URL-encoded into a
single path segment — and `follow.from` start pages); and a path glob
(`*` one segment, `**` any depth) a _followed_ link must match. A link
found on a page is queued only when it is on the origin, matches the
pattern, and is within `follow.depth` (≤ 3) of a start page. Nothing a
page says widens that. Every URL also goes through the egress guard
before it loads, the browser's egress proxy still pins every connection,
and a page that redirects off the origin is recorded as failed and not
read. At most 200 pages per crawl.

**Learning.** `inferCrawlPattern` turns two or more example URLs into
the origin and pattern (segments the examples share are kept, the ones
that differ become `*`) and, when exactly one segment varies, a template
over the examples' values. `sandbox_crawl_plan` shows the result — and
exactly which pages a crawl would read — without fetching anything.
`saveAs` keeps a crawl's recipe by name per person
(`sandbox_crawl_recipes`), so a later run or chat re-crawls it
(`recipe`) or carries a stopped crawl on (`resume`).

**What is kept per page** (`crawl-page-script.ts`, run in the page):
the text of its `<main>` landmark when it has one (`region: "auto"`) —
without the header, nav, footer and cookie banner every page repeats —
and every visible table as its header and rows, with collapsed detail
rows and icon-font text ("expand_more") dropped. A page whose links are
followed is first scrolled through a screen at a time, collecting links
at each step: a long index in a virtual list renders only the rows in
view (the HL7 segment list shows 16 of 110 without it).

**Running** (`apps/worker-sandbox/src/crawler.ts`). The call returns at
once with a crawl id; the crawl runs in its own browser context (never
the caller's interactive session), at most two crawls at a time per
worker, a page at a time with a short pause between pages. Progress — the
pages read, the queue left — is written after every page, so a crawl
that reaches its page budget, is stopped (`sandbox_crawl_stop`), or is
cut off by a worker restart (released as `stopped` by the sweep) resumes
exactly where it was. `sandbox_crawl_status` waits up to 45 s for a
running crawl (inside an agent's 60 s tool-call limit) and lists its
pages; `sandbox_crawl_read` hands back several pages per call, tables as
Markdown, bounded by `maxChars` (≤ 30,000) with where to continue.

**Storage** (migration 156): `sandbox_crawls` (the recipe, status, queue
and counts), `sandbox_crawl_pages` (one row per page; its content sealed
under a key derived per subject from the worker's sealing key, as
browser state is — a worker without `SANDBOX_ENV_SECRETS_KEY` /
`TOKEN_ENCRYPTION_KEY` offers no crawls) and `sandbox_crawl_recipes`.
Every read is scoped to the caller's subject. Crawls and their pages are
swept 30 days after they start; recipes stay until replaced.

## `sandbox_run_python` — a script over the caller's own files

The one thing on this surface that runs code the model wrote, added
after "curated verbs, not a shell" for a reason that case made plain: a
staged workbook of five thousand patients had to be matched against one
of seventy thousand by MRN to carry each person's real consent flags
across, and the only tools were text extraction with a character cap.
A model doing that by reading dumps and retyping values puts the wrong
phone number or the wrong consent flag on the wrong patient at that
scale, and nothing in the output looks wrong. The data-level step has to
be a program, and the program has to run where the bytes are.

So, as code workspaces did (`sandbox-workspaces-design.md`, "Why a
shell"), the line moves from _what_ runs to _who runs it and where_ —
and here it can be drawn tighter than a workspace's, because a script
over a person's data needs nothing a repository's test suite needs:

- **Where.** A directory made for the run under `SANDBOX_RUNS_DIR`
  (default `/runs`, no volume) and removed when it ends however it
  ends — `main.py` read-only, `in/` holding **copies** of the staged
  files the call named (or all of them), read-only, by filename with a
  repeat numbered; `out/` empty; `home/` as `HOME` and `TMPDIR`, so
  nothing lands in a shared `/tmp`. The staged-file disk itself is
  root's: a run cannot read it, and rewriting `in/report.xlsx` changes
  the copy.
- **Who.** The caller's own unprivileged uid (`execUidFor`), dropped
  with `setpriv` — no groups, no capabilities, `no-new-privs` — exactly
  as a workspace command is. Without root (a developer's checkout) the
  run is the worker's own user, logged at boot and named in every
  result.
- **No network.** The interpreter starts in a network namespace of its
  own holding a down loopback and nothing else — the gap a workspace
  command has to leave open, closed. Two ways to make one, tried in
  order at boot (`verifyNetworkIsolation`): `unshare --net` as root,
  _before_ the uid drop, so the dropped process holds nothing to undo
  it (needs `CAP_SYS_ADMIN`); else `unshare -Un` _after_ the drop, a
  user namespace of the caller's own with their uid mapped to itself
  (needs unprivileged user namespaces, and works on a developer's
  checkout without root). Docker's default profile withholds both, and
  then the worker **fails closed** (`features.ts`, `decideScriptsFor`):
  the verb answers 503 `scripts_unavailable` with the reason, `/health`
  says `scripts: network_only` and the web app withholds the tool — a
  tool that tells the model "there is NO network" must not quietly run
  with one. An organization that accepts runs on the container's network
  says so with its **Allow scripts on the worker's network** switch
  (Settings → Sandbox); the description then tells the model the script
  has the worker's network, and every result carries `networkIsolated`
  so each one says so too (`DEPLOYMENT.md`).
- **How much.** A process ceiling (64, per uid), an address-space
  ceiling (the organization's "Script memory" setting, default 2 GB — a `MemoryError`, not
  a dead container), a file-size ceiling, no core dumps, a wall clock
  (60 s by default, 10 min at most) that kills the whole process group,
  output bounded in memory and clipped head-and-tail for the model, one
  run per caller at a time and four per worker. A caller that goes away
  mid-run takes the run with it.
- **What runs.** `python3 -I -B main.py`: isolated mode — no `PYTHON*`
  variables, no user site, no script directory on the path — with an
  environment built from nothing plus Python's own switches, in a
  pinned virtual environment the image carries read-only under
  `/opt/sandbox-python`. No pip, no network to pip from. What it
  carries is `SCRIPT_LIBRARIES` (`packages/connector-sandbox/src/scripts.ts`)
  — one list the Dockerfile installs, the worker probes at boot (logging
  what it found and warning about what it did not) and the tool's
  description recites: the data libraries (pandas, numpy, openpyxl,
  XlsxWriter, python-dateutil) and the **document libraries** —
  python-docx, python-pptx, reportlab, pypdf, Pillow, matplotlib (the
  Agg backend is preset) — which are what let a script author a Word
  document, a deck, a PDF or a workbook richer than Markdown can express
  (a staged picture or chart placed in it, a plot from the data, a
  layout, a template filled) and update an existing one in place:
  `sandbox_fetch_from_fileshare` the workbook in, open it with openpyxl
  under `in/`, change what the task asks, save it under `out/` with its
  formatting kept, `fileshare_request_file_upload` +
  `sandbox_send_to_upload` it back where it came from.
- **What comes back.** Exit, both streams, the inputs' paths, and every
  regular file left directly in `out/` — not a directory, not a symlink,
  not a hidden file, not an empty one — staged through `stageBytes`
  (`apps/worker-sandbox/src/staging.ts`), the same quota, cap and TTL
  as a fetched URL or a rendered document. What could not be staged is
  named with why. A script cannot stage more than a person could.

Per-command network namespaces were named in the workspaces design as
"the next step if placement is not enough"; this is that step, taken
first where it costs nothing to take.

## Tool scripts — tools called from one program

`execute_tools` (a chat's: apps/web's `lib/chat/execute-tools.ts`, docs/chat.md "Tool scripts"; a bot's: apps/worker-agents' `tool-script.ts`) runs a JavaScript program a model wrote, on this worker, started the way a Python script is: a throwaway directory under the runs root, the caller's own uid, an environment built from nothing, a process ceiling, **no network**. It runs on the worker's own Node (`process.execPath`), so it needs no interpreter found at boot, with V8's heap bounded by a flag in place of the address-space ceiling Node will not start under. It is served under the same two organization switches as scripts (`decideScriptsFor`), and `/health` reports it as `toolScripts`.

What is new is a way back. The program gets a `tools` object from a small harness (`TOOL_SCRIPT_HARNESS`, @renkei/connector-sandbox's `tool-scripts.ts`); a call is a JSON line on its descriptor 3 and the answer a line on its stdin (`runProcess`'s `channel`), so nothing it prints can be mistaken for either. The worker makes no call: `POST /v1/scripts/tools/run` answers with a stream — `started` with the run's id, a `call` line per ask, a `beat` every twenty seconds so nothing in between hangs up on a quiet run, and `done` with the outcome — and the caller posts each answer to `/v1/scripts/tools/answer` with the run's id, taken only from the subject that started the run, and reaching this instance because a caller's calls always do (routing). So the sandbox holds no token and gains no network; the caller decides each call under its own rules.

A program spends no model tokens, so it may run up to eight hours and ask for 10,000 calls; a worker runs sixteen at once, four for one caller. It ends early three ways — the caller's `POST /v1/scripts/tools/stop`, its time, its last call — and each time it is **told before it is killed**: a `stop` line on its stdin, on which the harness sets `run.stopped` and rejects the calls in flight and every later one with an error named `ScriptStopped`, then `TOOL_SCRIPT_STOP_GRACE_MS` (ten seconds) to return what it has. The outcome says why it was stopped (`stopped`) beside what it printed and returned, so hours of work are not lost with the process. Only a caller that hangs up on the stream takes the program with it at once.

**Steps.** The harness also gives the program `run.step(name, fn)`. A step is a line on descriptor 3 as it starts and as it ends (`working`, then `done` with its value, or `failed` with the error), which the worker passes on as a `step` line of the stream; a call made inside a step carries the step's key (an `AsyncLocalStorage` in the harness). The caller may send `saved` with the run, a map of step key to value from an earlier run, which the worker writes beside the program (`saved.json`, 4 MB at most); a step found there answers `kept` and returns the value without running. The worker keeps nothing between runs: where the values live, and whether a program is started again, is the caller's (`openScriptRun` in @renkei/sandbox-client; docs/chat.md "Checkpoints", docs/agents.md). A program may name 2,000 steps.

## Tool inventory

| Tool                           | Kind | What it does                                                                                                                                                                                                                                                                         |
| ------------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sandbox_download_url`         | Act  | Fetch an `https://` URL into the scratch space (SSRF-guarded, byte-capped).                                                                                                                                                                                                          |
| `sandbox_fetch_page`           | Read | Fetch an `https://` URL through the same guard and answer its readable text — a page's title, main content and links, or a PDF/Office file's extracted text — keeping nothing.                                                                                                       |
| `sandbox_fetch_from_fileshare` | Act  | Pull a file from a connected SMB/SFTP share straight in, server-to-server.                                                                                                                                                                                                           |
| `sandbox_render_document`      | Act  | Render Markdown/CSV/JSON text (never bytes) into a `.docx`/`.pptx`/`.pdf`/`.xlsx` — or stage a text format as written — with `@renkei/document-render` (also what `chat_write_file` uses).                                                                                           |
| `sandbox_render_chart`         | Act  | Draw Mermaid text (a bar/line chart, pie, Gantt, flowchart, sequence diagram, …) as a PNG, SVG or one-page PDF in the worker's own Chromium, staged here (the chat's `chat_write_chart` renders the same way).                                                                       |
| `sandbox_run_python`           | Act  | Run Python the model wrote over copies of the caller's staged files — as their own uid, with no network, a memory and time ceiling — and stage back what it writes under `out/`; with the document libraries, how a richer document is authored or an existing one updated in place. |
| `sandbox_generate_image`       | Act  | Draw a picture from the agent's own prompt with the org's image generation model, rebuilt from its pixels and staged here (the chat's `chat_generate_image` attaches the same drawing to the chat). Only where the org has an image model.                                           |
| `webex_download_attachments`   | Act  | Pull a WebEx message's attachments straight in with the caller's own grant (registered by the WebEx connector, only where a worker is configured).                                                                                                                                   |
| `sandbox_list_files`           | Read | What's currently staged, with size and expiry.                                                                                                                                                                                                                                       |
| `sandbox_stat_file`            | Read | Filename/content type of one staged file.                                                                                                                                                                                                                                            |
| `sandbox_read_file`            | Read | Extracted text of a staged file (same extractor as `fileshare_read_file`).                                                                                                                                                                                                           |
| `sandbox_delete_file`          | Act  | Remove a staged file ahead of its TTL.                                                                                                                                                                                                                                               |
| `sandbox_send_to_upload`       | Act  | Forward a staged file's bytes into a pending `*_request_*_upload` slot.                                                                                                                                                                                                              |
| `sandbox_browser_navigate`     | Act  | Open an `https://` URL in the caller's browser session; answers a snapshot.                                                                                                                                                                                                          |
| `sandbox_browser_snapshot`     | Read | Re-read the open page (title, URL, text, `[eN]`-ref'd controls).                                                                                                                                                                                                                     |
| `sandbox_browser_click`        | Act  | Click an element by ref; answers the snapshot of wherever that led.                                                                                                                                                                                                                  |
| `sandbox_browser_type`         | Act  | Replace a field's text by ref — or fill it from a stored secret the model never sees — optionally pressing Enter.                                                                                                                                                                    |
| `sandbox_browser_list_secrets` | Read | The stored secrets' names, fields, hosts and lock state; never values.                                                                                                                                                                                                               |
| `sandbox_browser_select`       | Act  | Choose option(s) of a `<select>` by ref.                                                                                                                                                                                                                                             |
| `sandbox_browser_press_key`    | Act  | Press one key (Escape, Tab, PageDown, ...) in the page.                                                                                                                                                                                                                              |
| `sandbox_browser_scroll`       | Act  | Scroll the page up/down by pixels, or bring one ref into view.                                                                                                                                                                                                                       |
| `sandbox_browser_run`          | Act  | Execute up to 20 steps (type, select, scroll, wait, click, ...) in one round trip.                                                                                                                                                                                                   |
| `sandbox_browser_back`         | Act  | Browser history back.                                                                                                                                                                                                                                                                |
| `sandbox_browser_screenshot`   | Act  | PNG of the open page, staged as a scratch-space file.                                                                                                                                                                                                                                |
| `sandbox_browser_close`        | Act  | Close the caller's session (pages, cookies, history).                                                                                                                                                                                                                                |
| `sandbox_crawl_plan`           | Read | Check a crawl's scope, or learn it from example URLs, and list the pages it would read; nothing is fetched.                                                                                                                                                                          |
| `sandbox_browser_crawl`        | Act  | Start a background crawl of many pages within one approved scope (or re-crawl a saved recipe, or resume a stopped crawl).                                                                                                                                                            |
| `sandbox_crawl_status`         | Read | A crawl's progress and page list, waiting up to 45 s; with nothing named, recent crawls and saved recipes.                                                                                                                                                                           |
| `sandbox_crawl_read`           | Read | Crawled pages' main text and tables (as Markdown), several per call.                                                                                                                                                                                                                 |
| `sandbox_crawl_stop`           | Act  | Stop a crawl after its current page; resumable.                                                                                                                                                                                                                                      |

`sandbox_render_chart`, the browser tools and `sandbox_run_python` exist
only for an organization that has turned charts, the browser and scripts
on under Settings → Sandbox, and only where the worker reports on
`/health` that it can do each (`@renkei/sandbox-client`,
`sandboxFeatures`).

## Deployment

`apps/worker-sandbox` — its own image (`renkei-sandbox`, the `sandbox`
target in `docker/Dockerfile`), its own named volume (`SANDBOX_DATA_DIR`,
default `/data`). The web app reaches it at `SANDBOX_WORKER_URL` with the
shared bearer key `SANDBOX_WORKER_API_KEY` (`apps/web/lib/sandbox/service-client.ts`).
Both unset means the `sandbox_*` tools simply don't register — closed,
never open, the same convention every other worker-backed connector
follows. Which features an organization gets is its own setting
(Settings → Sandbox); `SANDBOX_BROWSER_EXECUTABLE` optionally points the
worker at a specific Chromium binary instead of the one baked into the
image. See `DEPLOYMENT.md` for the full env contract.
