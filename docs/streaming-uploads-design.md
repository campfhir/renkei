# Streaming uploads — design

Status: steps 1 and 2 of "Order of work" are built. Step 1: the `renc3b`
envelope in `@renkei/crypto`, blocks and ranges in `@renkei/blob-store`,
`sealStream`/`openStream` on `ContentCipher`. Step 2:
`openAttachmentStream`, the download route streaming and answering
`Range`, and `readAttachmentBytes` refusing a file over 100MB.

Step 3 is built on the server: the `uploads` table and store domain, the
"Largest upload" setting, the five upload routes (`lib/uploads/`), the
part route out of the request proxy, the expiry sweep, and every file
write (one-shot uploads, replace, promote, seal in place) going out as
`renc3b`; and in the browser: every screen that uploads an artifact (the
composer, the Artifacts page, a space's card, the code add-files
modal) sends it in parts through `lib/uploads/send-upload.ts`, three
parts at a time, a failed part sent again up to four times
(`upload.model.ts`). Not built yet in step 3: pausing an upload and
picking it up after a page reload (the server keeps what it has for a
week and answers which parts are in, but no screen asks), and replacing
an existing artifact through an upload in parts (replace stays one-shot,
within the direct limit).

Steps 4 and 5 are built:

- **Step 4, destinations that take a file in pieces.** Each keeps its
  own count of what has arrived, and a piece that starts anywhere else
  is answered with where to carry on.
  - _A code space's checkout._ The sandbox worker's
    `/v1/workspaces/upload-part`: a partial file beside the checkout,
    renamed into place at the end. `sbWorkspaceUploadPart` streams a
    piece to it; the code add-files modal sends pieces of 8 MiB
    (`lib/uploads/pieces.ts`), so a file put into a checkout is bounded
    by the workspace's size, not 50 MiB.
  - _A network share._ `ShareBackend.writeAt` (SMB and SFTP), the
    shares worker's `/v1/write-part` (4 MiB blocks onto a
    `.name.renkei-partial` beside the target, renamed over it when
    whole), the delegate's `forward/fileshares/write-part`, which
    streams the body through after opening the person's credential, and
    `fsWritePart` / `fsDiscardPart`.
  - _A OneDrive or SharePoint folder._ A Graph upload session worked a
    piece at a time (`connector-microsoft/src/upload-session-pieces.ts`):
    30 MiB pieces, Graph's `nextExpectedRanges` the truth, a session
    Graph forgot starts the file again. The session's address is kept
    on the transfer between deliveries, sealed under the file's key.
  - OnBase does not stream and is not planned to: it stays within the
    direct limit.
- **Step 5, transfers.** The `file_transfers` table and store domain;
  the `filetransfers/move` handler in `apps/worker`
  (`handlers/file-transfers.ts`), for the three destinations above; the
  routes that start one (`POST /api/code/spaces/{id}/transfers`, and
  under a chat; "Copy to a network share" for a file over the direct
  limit; a slot upload, below), list them (`GET /api/transfers`,
  `?spaceId=` for one space's) and pause, resume or cancel one
  (`POST /api/transfers/{id}`); the `code_add_chat_file` tool; and the
  transfers list on the Artifacts page and above a code space's file
  tree (`transfers-panel.model.ts`), with sizes in B to PB. Cancel
  removes what the destination holds of the file, and a transfer nothing
  has moved for 7 days is cancelled.
- **Upload slots.** `upload_slots.max_bytes` is a `bigint` (migration
  208). A slot for a share or a drive folder is minted up to "Largest
  upload" (`lib/uploads/slot-plan.ts`); its page sends a file over the
  direct limit in parts on the slot's bearer (`/api/upload/{slot}/parts`,
  `…/parts/{n}`, `…/complete`: `lib/uploads/slot-uploads.ts`), the slot
  `receiving` meanwhile; the file becomes the person's artifact and its
  copy to the destination starts as a transfer. One request to a slot
  takes no more than a direct attachment. From a shell (`curl`) a slot
  still takes one request only.

Three things were built differently from what this document first said,
and the sections below still describe the first idea in places:

- **The sandbox destination is a code workspace's checkout**, not the
  chat's scratch space: `chat_attach_to_sandbox` writes to scratch,
  which is 200 MB, so a large file has nowhere to go there.
- **A transfer rides the events queue in slices.** One delivery moves
  pieces for up to four minutes, inside the queue's ten-minute lease,
  then queues the next slice; there is no long-running claim. The row's
  offset is written after every piece (32 MiB), which is what the list
  shows.
- **A lapsed sign-in pauses a transfer and it stays paused** until the
  person resumes it; it does not resume by itself.

Built since, with steps 6 and 7:

- **The part code is shared.** `@renkei/uploads` (`packages/uploads`)
  holds how a file is cut into parts (`plan.ts`), sealing one part into
  a block and recording it (`storeUploadPart`), and turning the blocks
  into the blob (`commitUploadBlocks`). The web app's upload routes and
  the worker both call it.
- **"Make a copy I own" of a large file is a transfer.** For a file
  over the direct limit the copy route starts an upload in the copier's
  name (`startCopyTransfer`), which checks the size and the allowance
  and mints the copy's key, and a transfer of kind `copy` that fills it:
  the worker opens the original with the copier's access, seals each
  part under the copy's key, and at the last part commits the blob and
  creates the copier's artifact, carrying the summary across. The route
  answers 202 with the transfer and the dialog hands over to the
  transfers list. Such a copy is stored without its text, as an upload
  that large is, and is attached to no space. Cancelling it gives the
  upload up, with its blocks and its key.
- **Step 6, the storage allowance.** `storageQuotaBytes` ("Storage per
  person" under Settings; 100GB by default, 0 for no limit). What counts
  is `artifacts.ownedTotals` plus `uploads.reservedBytes`
  (`lib/uploads/storage-use.ts`); what fits and what a refusal says is
  `lib/uploads/storage-allowance.ts`. It is checked when an upload
  starts (so also a slot upload and a large copy), before a small copy,
  and before a hand-over, against the new owner's room. The Artifacts
  page shows used of allowed beside the count of the person's files, in
  amber from nine tenths.
- **Step 7, the docs**: `docs/chat.md`, `docs/artifacts-design.md`,
  `DEPLOYMENT.md` ("Large files through the proxy") and the changelog.

Not built: files a chat's tools generate and a replace are not checked
against the allowance (they are bounded by the direct limit); the
Artifacts list does not sort by size; the executor signature
(`{ sizeBytes, stream(), bytes() }`) and `pipeBody`, which nothing needs
now that large files reach a destination as transfers; the Files
browser's own upload to a share, still one request; a large file through
a slot from a shell; speed in the list; and from step 3, pausing an
upload across a page reload and replacing an artifact in parts.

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

| Where                                                                       | What it does                                                                                                              |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `app/api/chat/attachments/route.ts:120`                                     | `await request.arrayBuffer()`                                                                                             |
| `lib/chat/artifact-routes.ts:177` (replace)                                 | `await request.arrayBuffer()`                                                                                             |
| `app/api/upload/[slotId]/route.ts:150`                                      | collects chunks, `Buffer.concat`                                                                                          |
| `app/api/code/spaces/[spaceId]/files/route.ts`                              | whole body, fixed 50 MiB (`UPLOAD_MAX_BYTES`)                                                                             |
| `app/api/fileshares/[shareId]/file/route.ts`                                | whole body                                                                                                                |
| `next.config.ts` `proxyClientMaxBodySize: '110mb'`                          | `proxy.ts` matches every route, so Next buffers each body up to this and cuts it off past it                              |
| `@renkei/crypto` `sealBytesWithResourceKey`                                 | one AES-256-GCM pass over the whole file; cannot be opened or sealed in pieces                                            |
| `lib/chat/attachments.ts` `createAttachment`                                | takes `bytes`, extracts text from them, seals, `putObject`                                                                |
| `readAttachmentBytes` and its 12 callers                                    | `getObject` then open whole; the download route included                                                                  |
| `@renkei/blob-store` `putObjectStream`                                      | streams, but in fixed 8 MiB blocks: 50,000 blocks × 8 MiB caps an object at 390 GiB; each request has a 90s total timeout |
| `lib/upload-executors.ts`                                                   | every executor takes a `Buffer`                                                                                           |
| `@renkei/worker-kit` `readBody`; the fileshares, OnBase and sandbox workers | whole body into a `Buffer`                                                                                                |
| `upload_slots.max_bytes`, `sandbox_files.size_bytes`                        | `integer` columns: nothing over 2 GiB fits                                                                                |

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
where it goes (`chatId`, `spaceId`, an `artifactId` to replace, a code
space path, a file share path, or an upload slot). The route checks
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
replace, the code space file route, the file share route) stay for
files within the direct limit, for API callers and the specs that stage
through them. They are rewritten on the same streaming writer: body to
sealer to store, with a copy kept in memory only because the size is
bounded and extraction needs it.

### Next's proxy

`proxy.ts` matches every path, and Next holds in memory the body of a
request the proxy runs on, up to `proxyClientMaxBodySize`, cutting it
off silently past that
(`node_modules/next/dist/docs/…/proxyClientMaxBodySize.md`). The part
route (`/api/uploads/{id}/parts/{n}`) is taken out of the proxy's
`matcher`, so its body reaches the handler as a stream. It loses what
the proxy did for it: its ids are checked by the handler, and the
upload is logged when it starts and completes rather than once a part.

The one-shot byte routes stay behind the proxy: they are bounded by the
direct limit and keep a copy in memory anyway, so
`proxyClientMaxBodySize` stays at 110mb for them.

**Not yet measured**: that the part route does not buffer follows from
Next's documentation and from the proxy not running on it; the process's
memory under a 100 MiB part has not been watched.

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
  salt and the header itself as info. Each file has its own key, so nonces can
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
key material in a second place. Copying a stored file does re-seal it,
as a transfer.

## The blob store

`BlobStore` gains the verbs a resumable upload and a ranged read need:

```ts
putBlock(key, index, body: AsyncIterable<Uint8Array>, length: number)
commitBlocks(key, count: number, contentType: string)
discardBlocks(key)
getObjectRange(key, offset: number, length: number)   // a stream
```

A range that starts at or past the object's end is a new error,
`OUT_OF_RANGE`.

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

| Reader                                                          | Change                                                                                                                      |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Download (`attachments/[id]/route.ts`)                          | streams; sends `Content-Length` (the plaintext size is in the row); answers `Range`, so a browser resumes a broken download |
| Copy to a share (`…/copy/route.ts`)                             | within the direct limit, as now; a stored file starts a transfer                                                            |
| Stage into the sandbox (`sandbox-file-tools.ts`)                | within the direct limit, as now; a stored file starts a transfer, bounded by the workspace's size                           |
| Preview, chart source, image source, OCR, digest, prompt blocks | unchanged; they refuse a stored file with a message that says why                                                           |
| Copy an artifact (`artifact-library.ts`)                        | within the direct limit, as now; a stored file starts a transfer                                                            |
| Promote, replace                                                | stream from one seal to another (promotion only ever applies to small files under a chat's key)                             |
| Seal-in-place of a pre-envelope file                            | unchanged; those files are small                                                                                            |

## Where a file can go

A destination either streams or is bounded by the direct limit. A
stored file reaches a streaming destination as a transfer (below).

| Destination                           | Streams | Notes                                                                                                                    |
| ------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------ |
| Artifact (chat, space, library)       | yes     | up to `maxUploadBytes`                                                                                                   |
| Sandbox workspace                     | yes     | bounded by `sandboxWorkspaceMaxBytes` (at most 64GB); the fixed 50 MiB `UPLOAD_MAX_BYTES` goes                           |
| Network share (SMB, SFTP)             | yes     | the worker pipes the body into the share; needs the SMB library to write from a stream — **to verify**                   |
| OneDrive / SharePoint                 | yes     | Graph upload sessions already send ranges; the executor reads the next range from the stream. Graph's own limit is 250GB |
| OnBase                                | yes     | already sent in parts; each part read from the stream                                                                    |
| Jira, JSM, Confluence, Webex, Outlook | no      | one multipart form; capped at the direct limit                                                                           |

`lib/upload-executors.ts` changes its signature from `Buffer` to a
source: `{ sizeBytes, stream(), bytes() }`, where `bytes()` is refused
over the direct limit. The streaming executors use `stream()`; the form
ones keep calling `bytes()`.

**Upload slots** (`/api/upload/[slotId]`): a slot's `max_bytes` becomes
`bigint`. A slot for a streaming destination may be minted up to
`maxUploadBytes` and its page uses the parts protocol with the slot's
bearer token; a slot for a form destination stays one request within the
direct limit. A streamed slot upload goes to the store first and is
forwarded as a transfer, so a vendor failure does not cost the person
the upload.

**Workers**: `@renkei/worker-kit` keeps `readBody` for JSON and gains a
capped `pipeBody` for byte endpoints. The fileshares, OnBase and sandbox
workers' byte endpoints use it.

## Transfers: moving a stored file in the background

A file within the direct limit moves inside the request or tool call
that asked, as now. A stored file cannot: staging a terabyte into a
sandbox takes hours, longer than any tool call, request or browser tab
should be held. Every move of a stored file out of the store is a
**transfer**: a row that says from where, to where and how far it has
got, worked in the background, and able to stop and carry on.

What is a transfer:

- pulling an artifact into a sandbox workspace (`chat_attach_to_sandbox`
  and the Files UI);
- copying an artifact to a network share, OneDrive/SharePoint or OnBase;
- forwarding a completed slot upload to its destination;
- "make a copy I own" of a file someone shared, which re-seals the bytes
  under the copy's key.

How it runs:

- **Start** checks access and room at the destination (the workspace's
  free space, the person's storage allowance for a copy), creates a
  `file_transfers` row and enqueues one message on `@renkei/queue`. The
  caller gets the transfer's id at once. A tool call answers the model
  "the file is being brought into the sandbox; it will be at `<path>`
  when the transfer finishes", and the chat is told when it does, the
  way a finished agent run is.
- **The worker** reads the source in ranges (`getObjectRange`, opened
  chunk by chunk) and writes them to the destination, recording the
  offset reached every few seconds.
- **Resume.** A transfer that was interrupted (a worker restart, the
  destination away, the person pressing Pause) is claimed again and
  carries on from where the _destination_ says it is, not from the row's
  last note. Each destination has a way to say so:

  | Destination               | How it resumes                                                                                                                         |
  | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
  | Sandbox workspace         | the worker writes to a hidden partial file and answers its length; a write names its offset; the file is renamed into place at the end |
  | SFTP / SMB share          | the same: a partial file, write at offset, rename                                                                                      |
  | OneDrive / SharePoint     | the upload session's `nextExpectedRanges`                                                                                              |
  | OnBase                    | the parts already accepted                                                                                                             |
  | Another artifact (a copy) | the blocks already put, as with an upload                                                                                              |

- **Unlike a batch job's item**, a transfer is meant to be re-run after
  a crash: writing the same range twice costs nothing and bills nothing.
  That is why it is its own small table and handler rather than a kind
  under `batch_jobs`, whose rule is that an item found `processing` on
  redelivery fails instead of running again
  (`docs/batch-jobs-design.md`).
- **Keys.** The worker opens the file through the delegate under the
  starter's access, so their key must be delegated (signed in, or their
  automation delegation standing), as a promotion needs now. If it
  lapses the transfer pauses with that reason and resumes when they are
  back.
- **What a person sees.** A transfers list (on the Artifacts page and
  in the sandbox's Files pane): the file, where it is going, how far,
  how fast, with Pause, Resume and Cancel. Cancel removes the partial
  file. Its rules are a model (`transfers.model.ts`).
- **Expiry.** A transfer that makes no progress for 7 days is cancelled
  and its partial file removed.

### Downloads to a person's own computer

A browser download is not a transfer: the bytes go to the person, not
to a place the server can write. It is pausable and resumable through
`Range`: the download route answers `Accept-Ranges: bytes`, a stable
`ETag` (the artifact id and when it was last replaced) and `206` for a
range, which is what a browser's own download manager uses to pause,
resume and recover from a dropped connection. The same route serves
command-line tools (`curl -C -`). Each range request passes the session
check again, so a resumed download needs a live session.

## Storage allowance

Nothing today limits how much one person stores, because 100MB files
made it moot. With terabyte files it is not.

- **The setting**: `storageQuotaBytes`, per person, set by an admin
  with the same byte-size field. Proposed default 100GB; 0 means no
  limit.
- **What counts**: the files a person owns (the sum of their
  `artifacts.size_bytes`) plus what their open uploads and copies have
  reserved. A file shared with them counts against its owner only.
- **It is a level, not a meter.** Deleting a file gives its room back
  at once; so does cancelling an upload. Nothing is counted
  cumulatively.
- **Where it is checked**: at the start of an upload or a copy, against
  the declared size, so a person is told before sending anything. The
  refusal says how far over they are and links to their files.
- **Making room.** The Artifacts page shows used and allowed, and sorts
  by size, so the largest files are the first thing a person sees when
  they need room. Deleting there is the existing delete, with its "who
  loses this" impact line.
- A file handed over (`transferArtifact`) counts against the new owner
  and is refused if it does not fit.

## Retention

A stored file is an artifact with its own key, so under today's rules
it outlives the chat it was uploaded in: `chatRetentionDays` does not
remove it. It goes when its owner deletes it. That is intended; the
storage allowance is what keeps this bounded.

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
- New table `file_transfers` and store domain `file-transfers`: id,
  starter, source artifact, destination (kind and where), size, offset
  reached, state (`queued`, `running`, `paused`, `done`, `failed`,
  `cancelled`), reason, timestamps. Its claim is a queue claim, like the
  other queues'.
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
  space's add-files modal and the Files browser use it. A file over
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
5. **Transfers.** The `file-transfers` domain, its queue and handler;
   offset writes in the sandbox and share workers; the transfers list.
   Until this merges, a stored file can be uploaded, downloaded, shared
   and deleted, and moving it anywhere else is refused with a message
   that says so.
6. **Storage allowance.** Can merge any time after step 3, and should
   merge before an organization raises `maxUploadBytes` far.
7. **Docs.** `docs/chat.md`, `docs/artifacts-design.md`, `DEPLOYMENT.md`
   (reverse proxy body limit and timeouts), the changelog.

## Decided

- `maxUploadBytes` defaults to the direct limit until an admin raises
  it.
- A storage allowance per person, which deleting files frees.
- A stored file outlives its chat and is deleted by its owner.
- Moving a stored file is a background transfer that can pause and
  resume; a download resumes through `Range`.
- The storage allowance defaults to 100GB per person; 0 means no limit.
  There is no organization-wide total.
- Transfers run in the general `apps/worker`, a small fixed number at
  once per instance; they move to a worker of their own if they crowd
  other work.
- When a person's sign-in or key delegation lapses during an upload or
  a transfer, it pauses, keeps what is stored, and carries on when they
  sign in again.
- Code space files are bounded by the workspace's size only, not by
  `maxUploadBytes`.

## Open questions

1. **Integrity of a part in transit.** TLS and the exact length check
   are what this design relies on. A per-part checksum header could be
   added, but hashing 100 MiB in the browser holds the part in memory.
