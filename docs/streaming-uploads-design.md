# Streaming uploads — design

Status: proposed, nothing built. Written to decide the shape before any
code changes.

Today a file is one buffer from the moment it arrives to the moment it
is stored, and again every time it is read. That is why "Max attachment
size" stops at 100MB: the bound in
`app/api/admin/org-settings/route.ts` is the largest file a web process
can afford to hold several copies of. This design makes the application
move a file of any size in constant memory, so the limit becomes a
choice an organization makes rather than a property of the code.

## Goals

- A person can upload a file of several terabytes. The application's
  memory use per upload does not grow with the file.
- Every upload route streams. No route reads a whole body into memory
  except where the consumer needs the whole file and the size is bounded
  by the direct attachment limit (below).
- An upload survives a dropped connection, a closed laptop and a
  restarted server: it resumes from the parts already stored.
- The reverse proxy in front of the app never sees a request body larger
  than one part (at most 100 MiB), whatever the file's size.
- Files stay sealed at rest under the key of the thing they belong to,
  exactly as now. The store still holds only ciphertext.
- A file too large to hand to a model directly is still useful: it is an
  artifact that can be downloaded, shared, staged into a sandbox or
  copied to a network share.

## Not in this design

- Signed URLs or browser-to-store uploads. Bytes keep going through the
  app, because the app is what seals them and what checks access
  (`contract.ts` says why for downloads; the same holds for uploads).
- `POST /api/account/import` and `POST /api/voice/transcribe`. Both
  parse or forward the whole body by nature and keep their own fixed
  caps.
- Vendors that take a file as one multipart form (Jira, Confluence, JSM,
  Webex, Outlook attachments). They stay bounded by the direct limit.

## What is in the way today

| Where | What it does |
| --- | --- |
| `app/api/chat/attachments/route.ts:120` | `await request.arrayBuffer()` |
| `lib/chat/artifact-routes.ts:177` (replace) | `await request.arrayBuffer()` |
| `app/api/upload/[slotId]/route.ts:150` | collects chunks, `Buffer.concat` |
| `app/api/code/projects/[projectId]/files/route.ts` | whole body, fixed 50 MiB (`UPLOAD_MAX_BYTES`) |
| `app/api/fileshares/[shareId]/file/route.ts` | whole body |
| `next.config.ts` `proxyClientMaxBodySize: '110mb'` | `proxy.ts` matches every route, so Next buffers each body up to this and cuts it off past it |
| `@renkei/crypto` `sealBytesWithResourceKey` | one AES-256-GCM pass over the whole file; cannot be opened or sealed in pieces |
| `lib/chat/attachments.ts` `createAttachment` | takes `bytes`, extracts text from them, seals, `putObject` |
| `readAttachmentBytes` and its 12 callers | `getObject` then open whole; the download route included |
| `@renkei/blob-store` `putObjectStream` | streams, but in fixed 8 MiB blocks: 50,000 blocks × 8 MiB caps an object at 390 GiB; each request has a 90s total timeout |
| `lib/upload-executors.ts` | every executor takes a `Buffer` |
| `@renkei/worker-kit` `readBody`; the fileshares, OnBase and sandbox workers | whole body into a `Buffer` |
| `upload_slots.max_bytes`, `sandbox_files.size_bytes` | `integer` columns: nothing over 2 GiB fits |

`artifacts.size_bytes` is already `bigint`.

## Two limits instead of one

`maxAttachmentBytes` has been doing two jobs. They separate:

- **Direct attachment limit** (`maxAttachmentBytes`, unchanged name and
  bound, 1MB–100MB, default 20MB). The largest file the application will
  hold whole in memory: to extract its text, put it in a prompt, OCR it,
  preview it, digest it, or post it to a vendor as a form. Every tool
  keeps reading this setting as it does now.
- **Largest upload** (`maxUploadBytes`, new, 1MB–4TiB). The largest file
  the store will take. Must be at least the direct limit. Default: the
  direct limit's default, so an organization that changes nothing
  behaves as it does today.

A file at or under the direct limit behaves as now. A file over it is a
**stored file**:

- It is always an artifact with a key of its own (`key_kind`
  `artifact`), never a plain chat attachment under the chat's key, so
  sharing or attaching it never has to re-seal its bytes.
- No text is extracted, it is not digested for search beyond its name,
  and it is never placed in a prompt. `extract_status` is a new value,
  `too_large`.
- In a chat it shows as a file chip marked as stored. The model is told
  its name, type and size, and that it can work with it by staging it
  into the sandbox or copying it to a share; `chat_read_attachment`
  answers that the file is too large to read directly.

The 4 TiB ceiling comes from the part size (next section), not from a
judgement about what is reasonable. The admin form shows the range, and
its byte-size field learns `TB` (`settings-form.model.ts` parses MB and
GB today).

## The upload protocol

One protocol for every file, in parts. A small file is one part.

```
POST   /api/uploads                      start
PUT    /api/uploads/{id}/parts/{n}       one part, raw bytes
GET    /api/uploads/{id}                 which parts are in
POST   /api/uploads/{id}/complete        commit, make the artifact
DELETE /api/uploads/{id}                 give up
```

**Start** names the file (`filename`, `contentType`, `sizeBytes`) and
where it goes (`chatId`, `projectId`, an `artifactId` to replace, a code
project path, a file share path, or an upload slot). The route checks
access to the target, `sizeBytes` against `maxUploadBytes`, and that the
target can take a file that size (a slot for Jira cannot). It answers
with the upload id, the part size and the part count.

**Part size** is the smallest of 8, 16, 32, 64 and 100 MiB that keeps
the file within 50,000 parts (Azure's limit on blocks in a blob). So a
file up to 390 GiB goes in 8 MiB parts, and only a file over 3 TiB needs
100 MiB ones. 50,000 × 100 MiB is 4.77 TiB, hence the 4 TiB ceiling. The
reverse proxy must allow a 100 MiB body plus headers; nothing larger is
ever sent.

**A part** is a `PUT` with an exact `Content-Length`: the part size, or
the remainder for the last one. The handler pipes the request body
through the sealer (below) into one block in the store. Nothing is
buffered beyond a sealing chunk (1 MiB). A part sent again replaces the
block, so a retry is safe. A body that ends short, or runs long, stores
nothing and answers 400.

**Resume**: the browser asks which parts are in and sends the rest. It
sends three or four parts at once. After a page reload the person picks
the file again and the uploader matches it to the open upload by name,
size and last-modified time.

**Complete** checks every part is in, commits the block list (the
object appears whole or not at all, as `putObjectStream` promises now),
creates the artifact row, and for a file within the direct limit runs
the extraction and digest that `createAttachment` runs today.

**Expiry**: an upload that is not completed within 7 days is abandoned.
That is Azure's lifetime for uncommitted blocks, so the store collects
them by itself; the `local` backend's sweep deletes its part files. For
scale: 4 TiB takes about 10 hours at 1 Gbit/s and about 4 days at
100 Mbit/s.

The existing one-shot routes (`PUT /api/chat/attachments`, the artifact
replace, the code project file route, the file share route) stay for
files within the direct limit, for API callers and the specs that stage
through them. They are rewritten on the same streaming writer: body to
sealer to store, with a copy kept in memory only because the size is
bounded and extraction needs it.

### Next's proxy

`proxy.ts` matches every path, and Next buffers the body of a request
the proxy runs on (that is what `proxyClientMaxBodySize` sizes). The
part route and the one-shot byte routes are taken out of the proxy's
`matcher`, so their bodies reach the handler as a stream. Their request
log line moves into the handlers. `proxyClientMaxBodySize` then returns
to a small value. **To verify when building**: the installed Next
(16.4.6) docs were not available while writing this, so the buffering
behaviour and the matcher exclusion need checking against
`node_modules/next/dist/docs/` and with a test that uploads a large
body and watches the process's memory.

### Slow connections

`next start` runs on Node's HTTP server, whose default limit for
receiving a whole request is 5 minutes. A 100 MiB part needs about
2.7 Mbit/s to arrive in time; an 8 MiB part needs 0.2 Mbit/s. Since only
files over 3 TiB use 100 MiB parts this is acceptable, but the limit
should be stated in `DEPLOYMENT.md` beside the reverse proxy's body
limit and timeouts.

## Sealing a file in pieces: `renc3b`

AES-GCM over the whole file cannot stream: nothing can be released until
the tag at the end is checked, and one key and nonce should not cover
terabytes. The new envelope seals a file as a sequence of chunks, each
checked on its own.

```
header   magic "renc3b\0" · key id length (1) · key id · salt (32)
         · chunk size (4, big-endian)
chunk i  ciphertext of up to <chunk size> plaintext bytes · tag (16)
```

- **File key**: HKDF-SHA256 of the resource key with the header's random
  salt and the key id as info. Each file has its own key, so nonces can
  be counters.
- **Nonce** of chunk `i`: an 11-byte big-endian counter and one final
  byte, 1 on the last chunk and 0 otherwise. A file cut short, or with
  chunks reordered or dropped, fails to open.
- **Associated data**: the header, on every chunk.
- **Chunk size**: 1 MiB. The last chunk may be shorter and is never
  empty unless the file is.

Because every chunk is the same size, chunk `i` sits at a known offset.
That gives two things the old envelope cannot: a part of an upload seals
to a block of a known length without seeing the rest of the file, and a
download can start in the middle (a `Range` request reads only the
chunks it needs).

`renc2b` stays readable. Files sealed under it are all within 100MB, and
`readAttachmentBytes` already tells envelopes apart by their magic.
Nothing is migrated; new writes use `renc3b`.

This construction (per-file key from HKDF, counter nonces, a final-chunk
flag) is the one used by Tink's streaming AEAD and by age. It goes in
`@renkei/crypto` beside the existing envelope, with tests for
truncation, reordering, a wrong key, and the empty file. `ContentCipher`
gains `sealStream` and `openStream` beside `sealBytes` and `openBytes`.

**Alternative considered**: a random file key stored in the artifact
row, wrapped under the resource key, so that a copy or a promotion
re-wraps 32 bytes instead of re-sealing the file. It was set aside
because stored files always have a key of their own, which already
removes re-sealing from sharing and attaching, and because it would put
key material in a second place. Copying a stored file does re-seal it
(see "Copies").

## The blob store

`BlobStore` gains the verbs a resumable upload and a ranged read need:

```ts
putBlock(key, index, body: AsyncIterable<Uint8Array>, length: number)
commitBlocks(key, count: number, contentType: string)
getObjectRange(key, offset: number, length: number)   // a stream
```

- **Azure**: `putBlock` is Put Block with the body streamed (the
  shared-key signature covers the length, not the content, so the length
  being known is enough). Blocks may be up to 4000 MiB from API version
  2019-12-12; the store uses `2023-11-03`. `commitBlocks` is Put Block
  List. `getObjectRange` is a `GET` with `x-ms-range`. The 90s
  whole-request timeout becomes an idle timeout for these calls.
- **Local**: a part is a file in a staging directory beside the object;
  commit concatenates them into place with a rename. Range is a file
  read at an offset.
- `putObjectStream` stays for the sandbox archives and gets a block size
  chosen from the length when the caller knows it.
- `stream.test.ts` and the local store's tests cover the new verbs the
  way they cover `putObjectStream`.

## Reading

`readAttachmentBytes` stays, for files within the direct limit, and
refuses a larger one before fetching it. A new
`openAttachmentStream(file, cipher, range?)` gives a stream of plaintext
for everything else. Each current reader:

| Reader | Change |
| --- | --- |
| Download (`attachments/[id]/route.ts`) | streams; sends `Content-Length` (the plaintext size is in the row); answers `Range`, so a browser resumes a broken download |
| Copy to a share (`…/copy/route.ts`) | streams to the share worker |
| Stage into the sandbox (`sandbox-file-tools.ts`) | streams to the sandbox worker, bounded by the workspace's size |
| Preview, chart source, image source, OCR, digest, prompt blocks | unchanged; they refuse a stored file with a message that says why |
| Copy an artifact, promote, replace (`artifact-library.ts`) | stream from one seal to another |
| Seal-in-place of a pre-envelope file | unchanged; those files are small |

## Where a file can go

A destination either streams or is bounded by the direct limit.

| Destination | Streams | Notes |
| --- | --- | --- |
| Artifact (chat, project, library) | yes | up to `maxUploadBytes` |
| Sandbox workspace | yes | bounded by `sandboxWorkspaceMaxBytes` (at most 64GB); the fixed 50 MiB `UPLOAD_MAX_BYTES` goes |
| Network share (SMB, SFTP) | yes | the worker pipes the body into the share; needs the SMB library to write from a stream — **to verify** |
| OneDrive / SharePoint | yes | Graph upload sessions already send ranges; the executor reads the next range from the stream. Graph's own limit is 250GB |
| OnBase | yes | already sent in parts; each part read from the stream |
| Jira, JSM, Confluence, Webex, Outlook | no | one multipart form; capped at the direct limit |

`lib/upload-executors.ts` changes its signature from `Buffer` to a
source: `{ sizeBytes, stream(), bytes() }`, where `bytes()` is refused
over the direct limit. The streaming executors use `stream()`; the form
ones keep calling `bytes()`.

**Upload slots** (`/api/upload/[slotId]`): a slot's `max_bytes` becomes
`bigint`. A slot for a streaming destination may be minted up to
`maxUploadBytes` and its page uses the parts protocol with the slot's
bearer token; a slot for a form destination stays one request within the
direct limit. A streamed slot upload goes to the store first and is
forwarded on completion, so a vendor failure does not cost the person
the upload.

**Workers**: `@renkei/worker-kit` keeps `readBody` for JSON and gains a
capped `pipeBody` for byte endpoints. The fileshares, OnBase and sandbox
workers' byte endpoints use it.

## Copies

Copying a stored file re-seals it under the copy's key, which for a
terabyte file takes as long as an upload. A copy over the direct limit
runs as a background job with progress, on the batch-jobs machinery
(`docs/batch-jobs-design.md`), and the copy appears in the library when
it finishes. Until that is built, a copy of a stored file is refused
with a message that says so.

## Storage use

Nothing today limits how much one person stores, because 100MB files
made it moot. With terabyte files it is not. This design adds a
per-person storage allowance as an org setting (`storageQuotaBytes`,
checked at start against the sum of the person's `artifacts.size_bytes`
plus their open uploads) and shows usage on the Artifacts page. The
default and whether an organization-wide total is also wanted are open
questions below.

## Data

- New table `uploads` and store domain `uploads` (`types.ts`,
  `postgres.ts`, `memory.ts`, `scenarios.ts`): id, owner, target (kind
  and ids), filename, content type, size, part size, blob key, the
  envelope header, which parts are in, state, `expires_at`. Methods:
  `start`, `recordPart`, `get`, `complete`, `abandon`, `listExpired`,
  `openBytesByOwner`. Each gets a differential scenario.
- `upload_slots.max_bytes` and `sandbox_files.size_bytes` to `bigint`.
- `artifacts.extract_status` gains `too_large`. No new column: the
  envelope's magic says how a file is sealed.
- `platform` settings: `max_upload_bytes`, `storage_quota_bytes`.

## The browser

- `lib/upload-file.ts` stays as the one-request sender and gains a
  sibling that drives the parts protocol, with the same `onProgress` and
  `signal`.
- The rules live in a model, `lib/uploads/upload.model.ts`: which parts
  are pending, sending, stored or failed; what a failed part does (retry
  with backoff, then pause the upload); what resume sends; when Complete
  is sent; what progress and time remaining read. Time and ids come in
  through actions. `upload.model.test.ts` is its spec ("a part that
  fails three times pauses the upload and keeps what is stored").
- The composer (`composer.model.ts`), the Artifacts page, the code
  project's add-files modal and the Files browser use it. A file over
  the direct limit is accepted and marked as stored, with a line saying
  what that means; a file over `maxUploadBytes` is refused before
  anything is sent.
- One Playwright spec walks the path end to end: a file of several parts
  (the part size is lowered for the suite through a variable named in
  `playwright.config.ts`), one part answered with a failure through
  `page.route`, the upload resuming, the artifact appearing, and the
  download matching. The rules stay in the model test.

## Logs

A started, completed and abandoned upload each log one line in the
shared vocabulary: `{actor} started uploading "{filename}" ({size}) to
{target}`. A part logs at verbose only. A refused part ends with what
did not happen (`…; the part was not stored and can be sent again`).

## Order of work

Each step leaves the app working and can merge alone.

1. **Primitives.** `renc3b` in `@renkei/crypto`; `putBlock`,
   `commitBlocks`, `getObjectRange` in both blob backends;
   `sealStream`/`openStream` on `ContentCipher`. No behaviour changes.
2. **Streamed reads.** `openAttachmentStream`; the download route with
   `Range`; the size guard in `readAttachmentBytes`.
3. **Uploads.** The `uploads` domain and migrations; the five routes;
   the one-shot routes on the streaming writer; the proxy matcher; the
   settings split and the admin form; the upload model, sender and UI.
   This is the step that lifts the limit for artifacts.
4. **Destinations.** Sandbox, shares, Graph and OnBase streaming; the
   executor signature; upload slots; `pipeBody` in the workers.
5. **Storage allowance and background copies.**
6. **Docs.** `docs/chat.md`, `docs/artifacts-design.md`, `DEPLOYMENT.md`
   (reverse proxy body limit and timeouts), the changelog.

## Open questions

1. **Default for `maxUploadBytes`.** Proposed: equal to the direct limit
   until an admin raises it. An alternative is a higher default (say
   5GB) so the feature is on without configuration.
2. **Storage allowance.** Per person only, or an organization total as
   well? What default? Without one, a single upload can fill the storage
   account.
3. **Retention.** `chatRetentionDays` deletes a chat's files. A stored
   file is an artifact of its own and outlives the chat under today's
   rules; confirm that is what is wanted for terabyte files.
4. **Integrity of a part in transit.** TLS and the exact length check
   are what this design relies on. A per-part checksum header could be
   added, but hashing 100 MiB in the browser holds the part in memory.
5. **Session lifetime during a long upload.** Each part resolves the
   person's key through the delegate. If their delegation or session
   lapses mid-upload the parts fail and the upload pauses until they
   sign in again; the stored parts are kept. Confirm that is acceptable
   for an upload that runs for days.
6. **Code project files.** They live in the sandbox workspace, so their
   ceiling is the workspace's size. Should the route also honour
   `maxUploadBytes`, or only the workspace's limit?
