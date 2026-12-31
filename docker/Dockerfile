# syntax=docker/dockerfile:1-labs
# The labs frontend supplies COPY --parents, which is what lets each stage pull
# in every workspace manifest by glob instead of by a hand-maintained list.

# Must match package.json's "packageManager" field. A bare `npm i -g pnpm`
# installs the latest major, which then tries to self-manage down to the pinned
# version by fetching a @pnpm/exe.<platform> binary it cannot verify against
# this lockfile — so the version is pinned here instead.
ARG PNPM_VERSION=10.34.6
# The pnpm left on the sandbox image's PATH for a code workspace's own
# commands, put there once the image's own install is done (see that stage).
# Not the repository's: pnpm 10 bundles tar 7.5.22 and cross-spawn 7.0.6,
# both with open advisories and no pnpm 10 release that fixes them; 12
# bundles tar 8 and no cross-spawn (12.31.0 for its tar 8.1.12: 8.0 has
# CVE-2026-162048 and 162092, fixed in 8.1.5). It reads a pnpm 9, 10 or 11 lockfile as
# it is, and in a project whose package.json names another pnpm in
# "packageManager" it fetches and runs that one.
ARG SANDBOX_PNPM_VERSION=12.31.0
# The build's git commit, baked into every stage's environment so the loggers
# can stamp each row with the exact code that produced it (version 0.43.0+sha),
# and the app's version (the release's tag), which they stamp with it and
# the web app shows — read from the environment now that no package manager's
# lifecycle variables surround the process (scripts/docker-build.sh and the
# CI workflow pass both).
ARG GIT_COMMIT=unknown
ARG APP_VERSION=dev
# Changes the upgrade layers' cache key: CI passes the UTC date, so each
# stage's `apk upgrade` / `apt-get upgrade` (and what follows it) is
# rebuilt at least daily instead of being restored from the layer cache
# with whatever packages were current when it was first built.
ARG DISTRO_REFRESH=unset

# Base images are pinned by digest as well as tag: the tag says what the
# image is, the digest says exactly which build of it, so an upstream
# re-tag changes nothing here until someone chooses it. Dependabot (docker
# ecosystem, .github/dependabot.yml) proposes the new digest when the tag
# moves. Every stage also upgrades the distribution's packages at build
# time (`apk upgrade`, `apt-get upgrade`), so a fix the distribution has
# shipped since the base image was built is in the image — the CI image
# scan fails on a fixable HIGH/CRITICAL, and the base image lags its
# distribution by days. Node itself is NOT a distribution package (it is a
# tarball in the base image) and Trivy does not identify it, so only a new
# base digest moves it: the weekly-security workflow compares the pinned
# digest's NODE_VERSION with the Node release index. Each upgrade sits
# under `ARG DISTRO_REFRESH`, so a cached upgrade layer is never more than a day old (see the ARG above).
#   docker.io/library/node:24-alpine         (every Node-only stage)
#   docker.io/library/node:24-bookworm-slim  (the sandbox: Chromium and the
#                                             toolchains need glibc)
#
# The images ship no package manager. npm (bundled with Node, with its own
# vendored tar, undici and brace-expansion) and the pnpm that installs the
# dependencies are build-time tools: every final stage removes them once
# the install is done and starts its process with `node` directly, from
# the app's own directory (the working directory pnpm would have given
# it). The scan then sees the application's dependencies and the runtime,
# nothing a running service never calls. The sandbox is the one exception
# for pnpm: a code workspace's own commands may want a package manager, so
# the pinned pnpm stays on its PATH; npm goes there too.

# Build stage
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS builder
ARG PNPM_VERSION

WORKDIR /app

# Install pnpm
ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && npm install -g pnpm@${PNPM_VERSION}

# The workspace whole: manifests, lockfile, patches and source. The install
# runs in the same step as the build below, not in a layer of its own.
# pnpm-workspace.yaml declares patchedDependencies; without the patch files
# themselves the install fails against the frozen lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps ./apps
COPY packages ./packages

# Belt and braces with .dockerignore's `**/.next`.
#
# A production build writes into apps/web/.next WITHOUT clearing it, so
# anything already there survives — and a developer's tree holds ~1GB of
# Turbopack dev output under .next/dev. That went into the builder here and
# then into the runtime image via `COPY --from=builder .../.next`, which is
# how the image quietly grew by a gigabyte of files that never serve a
# request. The ignore rule is the real fix; this line means a regression in
# that file costs a slow build instead of a broken image.
RUN rm -rf apps/web/.next

# Install, compile the migrations, build the web app, then drop
# node_modules, all in one step, so the builder's dependencies (every dev
# dependency of the workspace, ~280MB compressed) are never a layer. As a
# layer they were cached in CI, and pulling that layer back from the GitHub
# Actions cache took about twice as long as a fresh install (42s against
# 20s). The runtime and migrate stages take only build output from here:
# .next, public, a few config files and packages/db/dist. .next's links into
# node_modules resolve against the runtime stage's own install, at the same
# paths. A local build keeps pnpm's store in a cache mount (never exported),
# so it reinstalls without downloading; in CI that mount starts empty.
#
# No Turbopack build cache: nothing carries .next/cache from one image build
# to the next, so writing it only cost time and put it in the builder layer
# and the GitHub Actions layer cache (next.config.ts, RENKEI_BUILD_CACHE).
# Whatever else lands in .next/cache is removed in the same step, because
# the runtime stage copies .next whole and starts with an empty cache.
#
# RENKEI_BUILD_TYPECHECK=off skips `next build`'s own type check. CI passes
# it because the commit has already passed the web app's typecheck
# (`next typegen && tsc`, route types included, in `unit (web)`) before
# the docker job starts. The default, on, is what a local
# scripts/docker-build.sh gets.
ARG RENKEI_BUILD_TYPECHECK=on
RUN --mount=type=cache,id=renkei-pnpm-store,target=/pnpm-store,sharing=locked \
    pnpm install --frozen-lockfile --store-dir /pnpm-store && \
    node packages/db/scripts/build-migrations.js && \
    RENKEI_BUILD_CACHE=off RENKEI_BUILD_TYPECHECK=${RENKEI_BUILD_TYPECHECK} \
      pnpm --filter renkei build && \
    rm -rf apps/web/.next/cache node_modules apps/*/node_modules packages/*/node_modules

# The renkei command (apps/cli, Go), built for every platform it is offered
# for. The web image hands these out from its Connectors page
# (apps/web/lib/cli/downloads.ts); nothing of Go is in the runtime image.
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS cli
ARG APP_VERSION
WORKDIR /src
COPY apps/cli ./
RUN sh build.sh /out "${APP_VERSION}"

# Web runtime stage
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS runtime
ARG PNPM_VERSION

WORKDIR /app

# Install dumb-init for proper signal handling and pnpm
ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

# Copy manifests and install only the web app's production dependencies.
# Optionals are NOT stripped here, unlike the worker and migrate stages: Next
# ships its native SWC binary as an optionalDependency, and next.config.ts has
# to be transpiled at startup. Without the binary in the image, `next start`
# downloads it from npm on every boot — slow, and broken on an offline host.
# pnpm's os/cpu fields mean only the matching platform binary is installed.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
# next declares @playwright/test as an OPTIONAL peer dependency (its opt-in
# experimental/testmode/playwright integration, which nothing here uses —
# next's own server bootstrap never imports it). Because apps/web also
# carries @playwright/test as a real devDependency (for the e2e/ screenshot
# rig), pnpm's peer auto-install satisfies that optional peer from it and
# bakes the resolution into next's locked identity in pnpm-lock.yaml — so
# `--prod` no longer excludes it: installing "next" now means installing
# whatever peer-resolved variant is locked, dev split or not. The three
# playwright packages that drags in (playwright, playwright-core,
# @playwright/test — trace viewer, recorder, AI agent skill files, no
# browser binaries) are dead weight in a production image; strip them
# after install rather than fight pnpm's peer resolution.
RUN pnpm install --frozen-lockfile --prod --filter renkei... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf node_modules/.pnpm/playwright@* node_modules/.pnpm/playwright-core@* \
      node_modules/.pnpm/@playwright+test@* \
      node_modules/.pnpm/node_modules/playwright node_modules/.pnpm/node_modules/playwright-core \
      node_modules/.pnpm/node_modules/@playwright && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

# The workspace packages ship TypeScript source (compiled into the build via
# transpilePackages); the workspace links still need the packages present, and
# each one's "main" points into src/.
COPY --parents packages/*/src ./

# Create the non-root user BEFORE anything it needs to own.
#
# Ordering matters more than it looks. `RUN chown -R nextjs:nodejs /app` at
# the end of the stage rewrote the metadata of every file above it, and in
# overlayfs a metadata change copies the file into a new layer — so that one
# line duplicated the whole application and weighed 697MB on its own, more
# than a third of the image. `COPY --chown` sets ownership as the bytes are
# written and costs nothing.
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nextjs -u 1001

# Copy built application from builder stage
COPY --chown=nextjs:nodejs --from=builder /app/apps/web/.next ./apps/web/.next
COPY --chown=nextjs:nodejs --from=builder /app/apps/web/public ./apps/web/public
COPY --chown=nextjs:nodejs --from=cli /out ./apps/web/cli-dist
COPY --chown=nextjs:nodejs --from=builder /app/apps/web/next.config.ts /app/apps/web/tsconfig.json /app/apps/web/proxy.ts ./apps/web/
# `next start` transpiles next.config.ts at boot and resolves its imports
# from disk, so every module the config pulls in has to be here too. Today
# that is the security-header rules and the moved addresses (one file each,
# no imports of their own); a config import that is missing here fails the
# container at start with
# "Failed to load next.config.ts … Cannot find module".
COPY --chown=nextjs:nodejs --from=builder /app/apps/web/lib/security-headers.ts /app/apps/web/lib/moved-addresses.ts ./apps/web/lib/

# The log-shipping key generator, runnable as a one-off container on a target
# machine (no repo checkout there):
#   docker compose -f docker-compose.yaml run --rm --no-deps renkei \
#     node scripts/generate-log-ship-keys.mjs
COPY --chown=nextjs:nodejs --from=builder /app/apps/web/scripts/generate-log-ship-keys.mjs ./apps/web/scripts/

# node_modules and the workspace sources stay root-owned and world-readable.
# The app only ever READS them, and a running service that cannot rewrite its
# own dependencies is the better arrangement anyway. Only the directories Next
# writes to at runtime need to belong to the user.
RUN mkdir -p /app/apps/web/.next/cache && \
    chown -R nextjs:nodejs /app/apps/web/.next/cache

# Switch to non-root user
USER nextjs

# Expose port (can be overridden with -e PORT=xxxx)
EXPOSE 3000

# Set environment variables
ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION}

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]

# Start the application from its own directory, as `pnpm --filter renkei
# start` would have: `next start` reads the project from the working
# directory, and lib/mockups resolves from it.
#
# Idle keep-alive connections are closed by the proxy in front, never by
# this server. Node's default closes one after five seconds, and a proxy
# that reuses it in that same instant gets the request back as a reset:
# the browser sees a navigation, a poll or a log report fail with nothing
# having reached a handler. 65 seconds outlasts the usual proxy pools
# (nginx's upstream keepalive_timeout and most cloud load balancers idle
# at 60s), as the workers' servers (packages/worker-kit/src/http.ts) and
# the e2e suite's already do.
WORKDIR /app/apps/web
CMD ["node", "node_modules/next/dist/bin/next", "start", "--keepAliveTimeout", "65000"]

# Worker stage - every long-running queue consumer, one image. The
# queue-consuming processes (interactive events, embeddings, agent runs,
# batch jobs) are compose services over this single image with different
# commands — the embeddings precedent, extended when apps/worker-agents
# arrived and again for batch-jobs-worker. That is why BOTH worker apps are
# installed and copied here: the agents worker is a separate app (its own
# deps and entry point), not a second script in apps/worker — batch-jobs,
# by contrast, IS a second script in apps/worker (start:batch-jobs),
# because it shares apps/worker's queue/handler plumbing directly. The
# file-share worker is NOT here: it ships as its own image (the
# `fileshares` stage below), so this image never carries the SMB/SSH
# protocol stack and the fileshare container never carries the agents' deps.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS worker
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

# Created before anything it owns — a trailing `chown -R /app` rewrites every
# file's metadata, and overlayfs copies each one into a new layer. See the
# runtime stage above for what that cost there.
RUN addgroup -g 1001 -S nodejs && \
    adduser -S worker -u 1001

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker... --filter @renkei/worker-agents... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

# The workers run TypeScript directly through tsx, so they ship source —
# their own and that of every workspace package they import. Owned by the
# runtime user at copy time; node_modules stays root-owned and readable,
# which is all a worker needs of it.
COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker/src ./apps/worker/src
COPY --chown=worker:nodejs apps/worker/tsconfig.json ./apps/worker/
COPY --chown=worker:nodejs apps/worker-agents/src ./apps/worker-agents/src
COPY --chown=worker:nodejs apps/worker-agents/tsconfig.json ./apps/worker-agents/

USER worker

ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION}

ENTRYPOINT ["dumb-init", "--"]
# tsx runs the TypeScript source directly, from the app's own directory as
# `pnpm --filter @renkei/worker start` did. The other processes off this
# image are compose commands over the same shape: another entry file for
# the embeddings and batch-jobs workers, and apps/worker-agents as the
# working directory for the agents worker (docker-compose.yaml).
WORKDIR /app/apps/worker
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# Fileshares stage - the file-share I/O service, its own image on purpose:
# it is the only process that opens SMB/SFTP sessions or decrypts share
# credentials, so its container carries exactly the protocol stack (the
# patched @tryjsky/v9u-smb2 among it) and nothing of the queue workers' LLM
# and connector dependencies — and it rolls out independently of them.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS fileshares
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

# Created before anything it owns — see the runtime stage for why a trailing
# chown -R would double the image.
RUN addgroup -g 1001 -S nodejs && \
    adduser -S worker -u 1001

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker-fileshares... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

# tsx runs TypeScript source directly; workspace links need the package
# sources present (only the filtered deps' node_modules were installed).
COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker-fileshares/src ./apps/worker-fileshares/src
COPY --chown=worker:nodejs apps/worker-fileshares/tsconfig.json ./apps/worker-fileshares/

USER worker

ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION}

EXPOSE 8090

# The service's own unauthenticated liveness endpoint (everything else on
# the port requires the bearer key).
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.FILESHARES_WORKER_PORT || 8090) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
WORKDIR /app/apps/worker-fileshares
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# OnBase stage - the OnBase egress service, its own image on purpose: it
# is the only process that dials a customer's on-prem OnBase API Server or
# Hyland IdP (the web app's SSRF guard refuses private hosts by design),
# and it rolls out independently of the queue workers.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS onbase
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

# Created before anything it owns — see the runtime stage for why a trailing
# chown -R would double the image.
RUN addgroup -g 1001 -S nodejs && \
    adduser -S worker -u 1001

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker-onbase... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

# tsx runs TypeScript source directly; workspace links need the package
# sources present (only the filtered deps' node_modules were installed).
COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker-onbase/src ./apps/worker-onbase/src
COPY --chown=worker:nodejs apps/worker-onbase/tsconfig.json ./apps/worker-onbase/

USER worker

ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION}

EXPOSE 8091

# The service's own unauthenticated liveness endpoint (everything else on
# the port requires the bearer key).
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.ONBASE_WORKER_PORT || 8091) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
WORKDIR /app/apps/worker-onbase
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# Mirth stage - the Mirth Connect egress service, its own image on purpose:
# it is the only process that dials an organization's Mirth Connect servers
# (typically on a private network the web app's SSRF guard refuses by
# design) or decrypts a person's stored Mirth credential, and it rolls out
# independently of the queue workers.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS mirth
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

# Created before anything it owns — see the runtime stage for why a trailing
# chown -R would double the image.
RUN addgroup -g 1001 -S nodejs && \
    adduser -S worker -u 1001

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker-mirth... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

# tsx runs TypeScript source directly; workspace links need the package
# sources present (only the filtered deps' node_modules were installed).
COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker-mirth/src ./apps/worker-mirth/src
COPY --chown=worker:nodejs apps/worker-mirth/tsconfig.json ./apps/worker-mirth/

USER worker

ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION}

EXPOSE 8093

# The service's own unauthenticated liveness endpoint (everything else on
# the port requires the bearer key).
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.MIRTH_WORKER_PORT || 8093) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
WORKDIR /app/apps/worker-mirth
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# Delegate stage - the one process that holds a key
# (docs/delegate-key-design.md): the only container that reads
# USER_KEY_ENCRYPTION_KEY, derives a person's key-encryption key, unwraps a
# chat's or project's data key, or opens a person's sealed values. Its own
# image so that key is set on exactly one service and it rolls out
# independently of the queue workers.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS delegate
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

RUN addgroup -g 1001 -S nodejs && \
    adduser -S worker -u 1001

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker-delegate... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker-delegate/src ./apps/worker-delegate/src
COPY --chown=worker:nodejs apps/worker-delegate/tsconfig.json ./apps/worker-delegate/

USER worker

ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION}

EXPOSE 8096

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.DELEGATE_WORKER_PORT || 8096) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
WORKDIR /app/apps/worker-delegate
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# Orchestrator stage - the process that makes, suspends, resumes and removes
# sandboxes (docs/sandbox-orchestrator-design.md). Its own image because it
# is the one container given the means to do that — the Docker engine's
# socket on a single host, the sandbox group's role on Azure — and it runs
# nobody's code, so nothing a sandbox runs is ever beside that means.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS orchestrator
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

RUN addgroup -g 1001 -S nodejs && \
    adduser -S worker -u 1001

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker-orchestrator... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker-orchestrator/src ./apps/worker-orchestrator/src
COPY --chown=worker:nodejs apps/worker-orchestrator/package.json apps/worker-orchestrator/tsconfig.json ./apps/worker-orchestrator/

USER worker

ARG GIT_COMMIT
ARG APP_VERSION
# The full commit: the tag of the sandbox image built from the same commit,
# which the orchestrator has its Azure sandbox group make a disk image from
# (packages/sandbox-orchestrator disk-image.ts).
ARG GIT_SHA=
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION} \
    GIT_SHA=${GIT_SHA}

EXPOSE 8097

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.SANDBOX_ORCHESTRATOR_PORT || 8097) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
WORKDIR /app/apps/worker-orchestrator
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# ADManager stage - the ManageEngine ADManager Plus egress service, its own
# image on purpose: it is the only process that dials an organization's
# ADManager Plus servers (typically on a private network the web app's SSRF
# guard refuses by design) or decrypts a person's stored authtoken, and it
# rolls out independently of the queue workers.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS admanager
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache dumb-init && npm install -g pnpm@${PNPM_VERSION}

# Created before anything it owns — see the runtime stage for why a trailing
# chown -R would double the image.
RUN addgroup -g 1001 -S nodejs && \
    adduser -S worker -u 1001

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker-admanager... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

# tsx runs TypeScript source directly; workspace links need the package
# sources present (only the filtered deps' node_modules were installed).
COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker-admanager/src ./apps/worker-admanager/src
COPY --chown=worker:nodejs apps/worker-admanager/tsconfig.json ./apps/worker-admanager/

USER worker

ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION}

EXPOSE 8095

# The service's own unauthenticated liveness endpoint (everything else on
# the port requires the bearer key).
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.ADMANAGER_WORKER_PORT || 8095) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
WORKDIR /app/apps/worker-admanager
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# Sandbox stage - the agent scratch-space worker, its own image on purpose:
# it is the first process that holds staged file bytes at rest, so it gets
# the same isolation as the fileshares/onbase workers — its own container,
# no published ports, and it rolls out independently of the queue workers.
#
# Debian rather than Alpine, unlike the other stages: this image also
# carries the headless Chromium behind the sandbox_browser_* tools
# (apps/worker-sandbox/src/browser.ts), and Playwright's browser builds only
# ship against glibc. `playwright-core install --with-deps` below pulls
# exactly the Chromium headless shell the pinned playwright-core version was
# tested with, plus its system libraries and fonts, into /ms-playwright
# where the unprivileged worker can read it — no distro Chromium of a
# different version, no download at container start.
#
# It also carries a developer's toolchain for the code workspaces behind
# the sandbox_workspace_* tools (apps/worker-sandbox/src/workspaces.ts):
# git for the checkout, ripgrep for search, and the languages and build
# tools a typical repository's own commands expect — Node and pnpm are
# already here; python3 with venv and pip, make and a C toolchain for
# native modules, jq, curl, unzip. util-linux supplies setpriv, which is
# how the worker drops each caller's commands to their own uid (and how
# the entrypoint drops itself when workspaces are off); the build checks
# it is there, because a missing one would show up only as a failed spawn
# on every command a caller runs.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS sandbox
ARG PNPM_VERSION

WORKDIR /app

ARG DISTRO_REFRESH
# The first line does nothing but change this layer's text, which rebuilds
# it within the day: raise the date when a distribution fix lands after the
# day's layer was cached and the scan cannot wait for the next UTC day.
# 2026-12-30: linux-libc-dev 6.1.196-1 (fifty HIGH kernel advisories).
RUN : "forced refresh 2026-12-30" && \
    apt-get update && \
    apt-get upgrade -y --no-install-recommends && \
    apt-get install -y --no-install-recommends \
      dumb-init ca-certificates libnss3-tools util-linux \
      git ripgrep openssh-client \
      python3 python3-venv python3-pip \
      build-essential pkg-config \
      jq curl unzip zip less procps \
      podman netavark aardvark-dns iptables && \
    rm -rf /var/lib/apt/lists/* && \
    npm install -g pnpm@${PNPM_VERSION} && \
    setpriv --version >/dev/null && podman --version >/dev/null && command -v certutil >/dev/null

# Podman: the container engine an ORCHESTRATED sandbox runs inside itself
# for code project services (docker/sandbox-entrypoint.sh starts it;
# docs/sandbox-orchestrator-design.md). No systemd in this image, so
# cgroups are managed directly and events go to a file; netavark is the
# network backend (the internal bridge a service sits on). Unused, and
# never started, on a shared worker.
RUN mkdir -p /etc/containers && \
    printf '[engine]\ncgroup_manager = "cgroupfs"\nevents_logger = "file"\n\n[network]\nnetwork_backend = "netavark"\n' \
      > /etc/containers/containers.conf

# The interpreter behind sandbox_run_python (apps/worker-sandbox/src/
# scripts.ts): a virtual environment of its own under /opt, apart from
# the system Python the language servers and a workspace's own commands
# use, holding the libraries a script reaches for — the list is
# SCRIPT_LIBRARIES in packages/connector-sandbox/src/scripts.ts, which
# the worker probes at boot and the tool's description recites, so keep
# the three together. The data libraries: pandas (with numpy), openpyxl
# to read and write .xlsx, XlsxWriter for a richer write. The document
# libraries, which let a script author a Word document, a slide deck, a
# PDF or a workbook richer than the Markdown renderers can express — a
# picture or a chart placed, a layout, a template filled — and update an
# existing file in place: python-docx, python-pptx, reportlab, pypdf,
# Pillow for the pictures themselves and matplotlib to plot data
# (headless; the worker sets MPLBACKEND=Agg on every run). Pinned,
# readable and executable by every caller's uid (a run is dropped to
# one), and never written to at run time: a script cannot pip install
# into it — it has no network to install from in any case, and pip itself
# goes, with the setuptools the venv seeded, once the libraries are in —
# so what runs is the script and exactly these libraries.
# SANDBOX_PYTHON overrides the path; the worker checks the interpreter
# and lists what it found at boot. pandas 2.3 and numpy 2.3 are the last
# lines with wheels for bookworm's Python 3.11 (pandas 3 and numpy 2.5
# need 3.12), as is matplotlib 3.10; a move to a newer base image lifts
# them together. Pillow and pypdf are exact pins that move when an advisory
# lands, not on their own: the image scan (CI's Trivy step) fails the build
# on a HIGH advisory against either, and both ship a steady stream of parser fixes — Pillow's
# current wheels are manylinux_2_28, which bookworm's glibc satisfies.
ARG PANDAS_VERSION=2.3.3
ARG NUMPY_VERSION=2.3.5
ARG OPENPYXL_VERSION=3.1.5
ARG XLSXWRITER_VERSION=3.3.7
ARG PYTHON_DATEUTIL_VERSION=2.9.0.post0
ARG PYTHON_DOCX_VERSION=1.2.0
ARG PYTHON_PPTX_VERSION=1.0.2
ARG REPORTLAB_VERSION=4.5.1
ARG PYPDF_VERSION=7.4.2
ARG PILLOW_VERSION=13.0.0
ARG MATPLOTLIB_VERSION=3.10.9
RUN python3 -m venv /opt/sandbox-python && \
    /opt/sandbox-python/bin/pip install --no-cache-dir --upgrade pip && \
    /opt/sandbox-python/bin/pip install --no-cache-dir \
      "pandas==${PANDAS_VERSION}" \
      "numpy==${NUMPY_VERSION}" \
      "openpyxl==${OPENPYXL_VERSION}" \
      "XlsxWriter==${XLSXWRITER_VERSION}" \
      "python-dateutil==${PYTHON_DATEUTIL_VERSION}" \
      "python-docx==${PYTHON_DOCX_VERSION}" \
      "python-pptx==${PYTHON_PPTX_VERSION}" \
      "reportlab==${REPORTLAB_VERSION}" \
      "pypdf==${PYPDF_VERSION}" \
      "Pillow==${PILLOW_VERSION}" \
      "matplotlib==${MATPLOTLIB_VERSION}" && \
    /opt/sandbox-python/bin/python3 -m pip uninstall -y pip setuptools && \
    chmod -R a+rX /opt/sandbox-python && \
    MPLBACKEND=Agg /opt/sandbox-python/bin/python3 -I -c "import pandas, numpy, openpyxl, xlsxwriter, docx, pptx, reportlab, pypdf, PIL, matplotlib; print(pandas.__version__)"

# Language servers for the code pane's editor (apps/worker-sandbox/src/
# lsp-sessions.ts; the registry of what each language runs is
# packages/connector-sandbox/src/lsp.ts). Each lands somewhere every
# caller's uid can read and execute, on the PATH a caller's process gets
# (workspaces.ts' SYSTEM_PATH: /usr/local/bin plus /usr/local/go/bin and
# /usr/local/cargo/bin), and writes its own state under the caller's HOME
# at run time, never here. One RUN per toolchain so a failed download
# names its toolchain, and so a version bump rebuilds one layer. The
# worker probes for each at boot and logs which it found; a language
# whose server is missing simply gets the tokenizer alone in the pane.
#
# Sizes are real (Rust and the JDK are the large ones — together these
# layers roughly double the image); an installation that wants a smaller
# sandbox can drop a RUN and lose only that language's server.
ARG TS_LANGUAGE_SERVER_VERSION=6.1.0
ARG TYPESCRIPT_VERSION=5.9.3
ARG PYRIGHT_VERSION=1.1.414
ARG GO_VERSION=1.27.5
ARG GOPLS_VERSION=v0.23.0
# gopls is built here rather than installed as released: its release pins
# golang.org/x/mod and golang.org/x/text at versions with open advisories
# (sumdb verification bypass, UTF-8 denial of service), so the build
# replaces those two with the versions below. The replacement is a
# `replace`, not a plain upgrade, because the patched x/mod and x/text
# themselves require a newer golang.org/x/tools than the gopls release
# compiles against — so x/tools is pinned to exactly the pseudo-version
# the release's go.mod names. Bump the three together with gopls; drop
# them once a release requires fixed versions itself.
ARG GO_X_TOOLS_VERSION=v0.47.1-0.20260707181000-a299dadba899
ARG GO_X_MOD_VERSION=v0.42.0
ARG GO_X_TEXT_VERSION=v0.43.0
# Exact versions, never `stable`/`latest`, and every download below is
# checked against the checksum its vendor publishes before anything is
# extracted or run — go.dev's .sha256 beside each tarball, rustup's
# .sha256 beside each archived rustup-init, Microsoft's .sha256sum.txt
# beside each JDK tarball, Eclipse's .sha256 beside each jdtls tarball. A tarball that does not
# match fails the build with sha256sum's own message.
ARG RUSTUP_VERSION=1.29.1
ARG RUST_TOOLCHAIN=1.99.0
ARG MICROSOFT_JDK_VERSION=21.0.12
ARG JDTLS_VERSION=1.64.0
ARG SALESFORCE_CLI_VERSION=2.161.15
ARG SALESFORCE_CLI_PROTOBUFJS_VERSION=7.6.6
ARG SALESFORCE_CLI_TAR_VERSION=8.1.12
ARG SALESFORCE_CLI_NPM_TAR_VERSION=7.5.24
ARG SALESFORCE_CLI_ES_TOOLKIT_VERSION=1.53.1
ARG SALESFORCE_CLI_WS_VERSION=8.23.4

# TypeScript/JavaScript, Python and shell: Node-based, beside the
# worker's own Node. The shell server lints through shellcheck when it
# finds one, so Debian's is installed with clangd below. No SQL server:
# the one the registry names (sql-language-server, packages/connector-
# sandbox/src/lsp.ts) has no release without critical advisories in its
# dependencies (mysql2 2.x, ssh2 0.8, tar 6), so SQL gets the tokenizer
# alone until it ships one; an installation that wants it anyway can add
# the package here.
RUN npm install -g \
      typescript-language-server@${TS_LANGUAGE_SERVER_VERSION} \
      typescript@${TYPESCRIPT_VERSION} \
      pyright@${PYRIGHT_VERSION} && \
    rm -rf /root/.npm && \
    typescript-language-server --version && pyright --version

# The shell server is installed from docker/bash-language-server rather than
# globally: bash-language-server 5.8.1 (the newest release) pins zod 3.25.76,
# which has an open HIGH advisory (CVE-2023-54404, the image scan's finding)
# fixed only in zod 4. The package.json there overrides zod to 4.6.6, the
# lockfile pins every package by checksum, and apply-zod4.mjs makes the two
# config schemas that behave differently under zod 4 (a nested .default({})
# and a .partial() of defaulted fields) act as they do under zod 3.
# verify-zod4.mjs then checks the patched schemas against answers recorded
# from zod 3, and the build fails if either script's expectations do not hold
# — which is what a different bash-language-server release will do, so a
# version bump there means re-reading this. Drop all of it, and install the
# server globally above again, once upstream ships a zod 4 release.
#
# The same package.json overrides minimatch to 11.0.10: editorconfig 3.0.2
# (how the server reads a project's .editorconfig for shfmt) asks for
# ~10.2.4, and the 10 line has no release with the fixes for
# GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4. editorconfig uses Minimatch
# and escape(), the same in 11; the build fails unless a section still
# matches the files it names and no others. Drop the override once
# editorconfig asks for minimatch >= 11.0.8.
COPY docker/bash-language-server /usr/local/lib/bash-language-server
RUN cd /usr/local/lib/bash-language-server && \
    npm ci --omit=dev --no-audit --no-fund && \
    rm -rf /root/.npm && \
    node apply-zod4.mjs node_modules/bash-language-server/out/config.js && \
    node verify-zod4.mjs node_modules/bash-language-server/out && \
    mkdir -p /tmp/ec/sub && printf 'root = true\n\n[*.sh]\nindent_size = 3\n\n[sub/**.{bash,zsh}]\nindent_style = tab\n' > /tmp/ec/.editorconfig && \
    node -e "const ec=require('editorconfig');if(require('minimatch/package.json').version!=='11.0.10'||ec.parseSync('/tmp/ec/x.sh').indent_size!==3||ec.parseSync('/tmp/ec/sub/y.bash').indent_style!=='tab'||ec.parseSync('/tmp/ec/x.txt').indent_size!==undefined)process.exit(1)" && \
    rm -rf /tmp/ec && \
    ln -s /usr/local/lib/bash-language-server/node_modules/.bin/bash-language-server /usr/local/bin/bash-language-server && \
    chmod -R a+rX /usr/local/lib/bash-language-server && \
    bash-language-server --version

# C and C++: Debian's clangd. R: Debian's R with the languageserver package
# from CRAN. Its heavier dependencies (stringi's ICU, xml2, roxygen2,
# lintr) come from Debian so nothing compiles them; the two bookworm does
# not package — styler and collections — install.packages pulls from
# CRAN itself, with styler's own dependencies from Debian below it.
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      clangd shellcheck \
      r-base-core r-cran-jsonlite r-cran-r6 r-cran-callr r-cran-fs r-cran-lintr \
      r-cran-repr r-cran-roxygen2 r-cran-stringi r-cran-xml2 r-cran-xmlparsedata \
      r-cran-r.cache r-cran-purrr r-cran-rlang r-cran-cli r-cran-vctrs r-cran-withr \
      r-cran-magrittr r-cran-rprojroot r-cran-digest && \
    rm -rf /var/lib/apt/lists/* && \
    R --slave -e 'install.packages("languageserver", repos = "https://cloud.r-project.org"); stopifnot(requireNamespace("languageserver"))' && \
    clangd --version

# Go and gopls: the toolchain under /usr/local/go (on every caller's PATH),
# gopls built with it into /usr/local/bin; the build caches go with the layer.
RUN ARCH="$(dpkg --print-architecture)" && \
    GO_TGZ="go${GO_VERSION}.linux-${ARCH}.tar.gz" && \
    curl -fsSL -o "/tmp/${GO_TGZ}" "https://dl.google.com/go/${GO_TGZ}" && \
    curl -fsSL -o /tmp/go.sha256 "https://dl.google.com/go/${GO_TGZ}.sha256" && \
    echo "$(cat /tmp/go.sha256)  /tmp/${GO_TGZ}" | sha256sum -c - && \
    tar -C /usr/local -xzf "/tmp/${GO_TGZ}" && rm -f "/tmp/${GO_TGZ}" /tmp/go.sha256 && \
    mkdir -p /tmp/gopls-build && cd /tmp/gopls-build && \
    export GOPATH=/tmp/gopath GOCACHE=/tmp/gocache && \
    printf '//go:build tools\n\npackage tools\n\nimport _ "golang.org/x/tools/gopls"\n' > tools.go && \
    /usr/local/go/bin/go mod init renkei/gopls-build && \
    /usr/local/go/bin/go mod edit -require "golang.org/x/tools/gopls@${GOPLS_VERSION}" \
      -replace "golang.org/x/tools=golang.org/x/tools@${GO_X_TOOLS_VERSION}" \
      -replace "golang.org/x/mod=golang.org/x/mod@${GO_X_MOD_VERSION}" \
      -replace "golang.org/x/text=golang.org/x/text@${GO_X_TEXT_VERSION}" && \
    /usr/local/go/bin/go mod tidy && \
    /usr/local/go/bin/go build -trimpath -o /usr/local/bin/gopls golang.org/x/tools/gopls && \
    cd / && rm -rf /tmp/gopls-build /tmp/gopath /tmp/gocache && \
    /usr/local/go/bin/go version && gopls version

# Rust and rust-analyzer: rustup's toolchain under /usr/local/rustup, shared
# read-only (workspaces.ts sets RUSTUP_HOME to it and CARGO_HOME under each
# caller's HOME), its proxies in /usr/local/cargo/bin on every caller's PATH.
RUN ARCH="$(dpkg --print-architecture)" && \
    case "$ARCH" in amd64) RUST_TRIPLE=x86_64-unknown-linux-gnu ;; arm64) RUST_TRIPLE=aarch64-unknown-linux-gnu ;; *) echo "no rustup build for $ARCH" >&2; exit 1 ;; esac && \
    RUSTUP_BASE="https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${RUST_TRIPLE}" && \
    mkdir -p /tmp/rustup && cd /tmp/rustup && \
    curl -fsSL -o rustup-init "${RUSTUP_BASE}/rustup-init" && \
    curl -fsSL -o rustup-init.sha256 "${RUSTUP_BASE}/rustup-init.sha256" && \
    sha256sum -c rustup-init.sha256 && chmod +x rustup-init && \
    RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo \
      ./rustup-init -y --no-modify-path --profile minimal \
        --default-toolchain "${RUST_TOOLCHAIN}" --component rust-analyzer --component rust-src && \
    cd / && rm -rf /tmp/rustup && \
    chmod -R a+rX /usr/local/rustup /usr/local/cargo && \
    RUSTUP_HOME=/usr/local/rustup /usr/local/cargo/bin/rust-analyzer --version

# Java: Eclipse JDT Language Server on the Microsoft Build of OpenJDK 21
# (jdtls needs 21; Debian bookworm ships 17), the exact version
# MICROSOFT_JDK_VERSION names, checked against the .sha256sum.txt
# published beside it; jdtls is the milestone's tarball checked against
# the .sha256 published beside it. The launcher, `jdtls`, is a Python
# script that copies its configuration under the
# caller's cache when the install is read-only, as it is here.
RUN ARCH="$(dpkg --print-architecture)" && \
    case "$ARCH" in amd64) JDK_ARCH=x64 ;; arm64) JDK_ARCH=aarch64 ;; *) JDK_ARCH="$ARCH" ;; esac && \
    mkdir -p /usr/local/java /usr/local/jdtls && \
    JDK_URL="https://aka.ms/download-jdk/microsoft-jdk-${MICROSOFT_JDK_VERSION}-linux-${JDK_ARCH}.tar.gz" && \
    curl -fsSL -o /tmp/jdk.tgz "${JDK_URL}" && \
    curl -fsSL "${JDK_URL}.sha256sum.txt" | awk '{print $1 "  /tmp/jdk.tgz"}' | sha256sum -c - && \
    tar -C /usr/local/java --strip-components=1 -xzf /tmp/jdk.tgz && rm -f /tmp/jdk.tgz && \
    JDTLS_BASE="https://download.eclipse.org/jdtls/milestones/${JDTLS_VERSION}" && \
    JDTLS_FILE="$(curl -fsSL "${JDTLS_BASE}/latest.txt" | tr -d '[:space:]')" && \
    curl -fsSL -o /tmp/jdtls.tgz "${JDTLS_BASE}/${JDTLS_FILE}" && \
    echo "$(curl -fsSL "${JDTLS_BASE}/${JDTLS_FILE}.sha256" | tr -d '[:space:]')  /tmp/jdtls.tgz" | sha256sum -c - && \
    tar -C /usr/local/jdtls -xzf /tmp/jdtls.tgz && rm -f /tmp/jdtls.tgz && \
    ln -s /usr/local/java/bin/java /usr/local/bin/java && \
    ln -s /usr/local/jdtls/bin/jdtls /usr/local/bin/jdtls && \
    chmod -R a+rX /usr/local/java /usr/local/jdtls && \
    java -version && test -x /usr/local/jdtls/bin/jdtls

# The Salesforce CLI, for a code project that is a Salesforce DX project:
# converting metadata pulled from an org into source format and the
# project's own offline commands. No org is ever signed in to from here —
# a deploy is the project's pipeline's (docs/salesforce-ci-design.md) — so
# it holds no credential; its state goes under the caller's HOME. 2.161.15
# is a release candidate (`latest-rc`), taken ahead of `latest` (2.160.6)
# because it is the first to bundle patched copies of minimatch, ws,
# websocket-driver and cross-spawn, which 2.159.7 needed replaced here by
# hand. The same version the starter CI blocks pin, as of their v2
# (packages/db/src/migrations/204-salesforce-ci-blocks-cli.ts).
#
# The CLI ships its dependencies inside its own package, and its usage
# reporter (o11y) pins protobufjs 7.5.6, which has an open HIGH advisory
# (CVE-2026-48712, the image scan's finding) fixed in 7.6.1; no CLI release
# carries the fix yet. So the bundled copy is replaced with the patched 7.x
# release, whose own dependencies the bundle already satisfies, and the
# build fails unless that copy is the one in place and still encodes and
# decodes. Drop the replacement, and the ARG, once a CLI release bundles
# protobufjs >= 7.6.1.
#
# The same for its two copies of tar (nineteen HIGH advisories published
# together, CVE-2026-140230 to 140252; one fixed in 7.5.24, the rest only
# in tar 8). The CLI's own copy, 7.5.24, is used by its templates alone,
# to unpack a custom template repository with extract({cwd, strip, file});
# tar 8 answers that call the same way and has no dependencies, so that
# copy is replaced with it, and the build fails unless it is in place and
# still unpacks a stripped archive. The copy inside the npm the CLI
# bundles (for `sf plugins install`) cannot follow: npm 11 and 12 call
# tar.c() as a stream, which tar 8 no longer returns, so `npm pack` fails
# on it. That copy goes from 7.5.22 to 7.5.24, inside the range npm asks
# for (^7.5.22) with the same dependencies, and the build fails unless
# that npm still packs and installs; the advisories 7.5.24 leaves open
# stay baselined for it in .trivyignore. Drop each replacement, and its
# ARG, once a CLI release bundles tar >= 8.0.2 there.
#
# And its es-toolkit, 1.52.0, which has an open HIGH advisory
# (CVE-2026-144776, code injection through a template string) fixed in
# 1.53.1, the version the workspace is held to as well. It has no
# dependencies; the build fails unless the copy in place is that one and
# still fills a template. Drop the replacement, and the ARG, once a CLI
# release bundles es-toolkit >= 1.53.1.
#
# And its ws, 8.23.1, which has four open HIGH advisories (CVE-2026-162252
# and CVE-2026-162253, fixed in 8.23.2, then CVE-2026-162250 and
# CVE-2026-162251, the image scan's findings, fixed in 8.23.4), each a
# patch release with no dependencies. The build fails unless the copy in
# place is that one and still carries a message from a client to a server
# and back. Drop the replacement, and the ARG, once a CLI release bundles
# ws >= 8.23.4.
RUN npm install -g --no-audit --no-fund @salesforce/cli@${SALESFORCE_CLI_VERSION} && \
    cd /usr/local/lib/node_modules/@salesforce/cli/node_modules && \
    npm pack --silent protobufjs@${SALESFORCE_CLI_PROTOBUFJS_VERSION} && \
    rm -rf protobufjs && mkdir protobufjs && \
    tar -xzf protobufjs-${SALESFORCE_CLI_PROTOBUFJS_VERSION}.tgz -C protobufjs --strip-components=1 --no-same-owner && \
    rm -f protobufjs-${SALESFORCE_CLI_PROTOBUFJS_VERSION}.tgz && \
    node -e "const pb=require('./protobufjs');const T=new pb.Type('T').add(new pb.Field('a',1,'string'));if(require('./protobufjs/package.json').version!==process.argv[1]||T.decode(T.encode({a:'ok'}).finish()).a!=='ok')process.exit(1)" ${SALESFORCE_CLI_PROTOBUFJS_VERSION} && \
    chmod -R a+rX protobufjs && \
    npm pack --silent es-toolkit@${SALESFORCE_CLI_ES_TOOLKIT_VERSION} && \
    rm -rf es-toolkit && mkdir es-toolkit && \
    tar -xzf es-toolkit-${SALESFORCE_CLI_ES_TOOLKIT_VERSION}.tgz -C es-toolkit --strip-components=1 --no-same-owner && \
    rm -f es-toolkit-${SALESFORCE_CLI_ES_TOOLKIT_VERSION}.tgz && \
    node -e "if(require('./es-toolkit/package.json').version!==process.argv[1]||require('./es-toolkit/compat').template('<%= a %>')({a:'ok'})!=='ok')process.exit(1)" ${SALESFORCE_CLI_ES_TOOLKIT_VERSION} && \
    chmod -R a+rX es-toolkit && \
    npm pack --silent ws@${SALESFORCE_CLI_WS_VERSION} && \
    rm -rf ws && mkdir ws && \
    tar -xzf ws-${SALESFORCE_CLI_WS_VERSION}.tgz -C ws --strip-components=1 --no-same-owner && \
    rm -f ws-${SALESFORCE_CLI_WS_VERSION}.tgz && \
    node -e "const {WebSocket,WebSocketServer}=require('./ws');if(require('./ws/package.json').version!==process.argv[1])process.exit(1);const s=new WebSocketServer({port:0,host:'127.0.0.1'});s.on('connection',(c)=>c.on('message',(m)=>c.send(String(m))));s.on('listening',()=>{const c=new WebSocket('ws://127.0.0.1:'+s.address().port);c.on('open',()=>c.send('ok'));c.on('message',(m)=>process.exit(String(m)==='ok'?0:1));c.on('error',()=>process.exit(1))});setTimeout(()=>process.exit(1),5000)" ${SALESFORCE_CLI_WS_VERSION} && \
    chmod -R a+rX ws && \
    npm pack --silent tar@${SALESFORCE_CLI_TAR_VERSION} tar@${SALESFORCE_CLI_NPM_TAR_VERSION} && \
    rm -rf tar npm/node_modules/tar && mkdir tar npm/node_modules/tar && \
    tar -xzf tar-${SALESFORCE_CLI_TAR_VERSION}.tgz -C tar --strip-components=1 --no-same-owner && \
    tar -xzf tar-${SALESFORCE_CLI_NPM_TAR_VERSION}.tgz -C npm/node_modules/tar --strip-components=1 --no-same-owner && \
    rm -f tar-${SALESFORCE_CLI_TAR_VERSION}.tgz tar-${SALESFORCE_CLI_NPM_TAR_VERSION}.tgz && \
    chmod -R a+rX tar npm/node_modules/tar && \
    mkdir -p /tmp/tarcheck/src/top/sub /tmp/tarcheck/out /tmp/tarcheck/pkg /tmp/tarcheck/app && \
    echo ok > /tmp/tarcheck/src/top/sub/f.txt && tar -czf /tmp/tarcheck/t.tgz -C /tmp/tarcheck/src top && \
    node -e "const v=(d)=>require(d+'/package.json').version;const [own,inner]=process.argv.slice(1);if(v('./tar')!==own||v('./npm/node_modules/tar')!==inner)process.exit(1);require('./tar').extract({cwd:'/tmp/tarcheck/out',strip:1,file:'/tmp/tarcheck/t.tgz'}).then(()=>process.exit(require('fs').readFileSync('/tmp/tarcheck/out/sub/f.txt','utf8').trim()==='ok'?0:1),()=>process.exit(1))" ${SALESFORCE_CLI_TAR_VERSION} ${SALESFORCE_CLI_NPM_TAR_VERSION} && \
    (cd /tmp/tarcheck/pkg && echo '{"name":"tarcheck","version":"1.0.0","files":["a.txt"]}' > package.json && echo ok > a.txt && \
      node /usr/local/lib/node_modules/@salesforce/cli/node_modules/npm/bin/npm-cli.js pack --silent --pack-destination /tmp/tarcheck >/dev/null) && \
    (cd /tmp/tarcheck/app && echo '{"name":"app","version":"1.0.0"}' > package.json && \
      node /usr/local/lib/node_modules/@salesforce/cli/node_modules/npm/bin/npm-cli.js install --no-audit --no-fund --silent /tmp/tarcheck/tarcheck-1.0.0.tgz && \
      test "$(cat node_modules/tarcheck/a.txt)" = ok) && \
    rm -rf /tmp/tarcheck /root/.npm && \
    SF_DISABLE_TELEMETRY=true SF_AUTOUPDATE_DISABLE=true sf --version

# Created before anything it owns — see the runtime stage for why a trailing
# chown -R would double the image.
RUN groupadd -g 1001 nodejs && \
    useradd -r -u 1001 -g nodejs -d /app -s /usr/sbin/nologin worker

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional \
      --filter @renkei/worker-sandbox... && \
    rm -rf /root/.pnpm-store /root/.npm

# The browser. PLAYWRIGHT_BROWSERS_PATH is set for the runtime too (below),
# so playwright-core resolves the very binary installed here. Headless
# shell only: the full Chromium build is twice the size and headless
# launches never use it.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN pnpm --filter @renkei/worker-sandbox exec playwright-core install --with-deps --only-shell chromium && \
    rm -rf /var/lib/apt/lists/* /root/.cache && \
    chmod -R a+rX /ms-playwright

# tsx runs TypeScript source directly; workspace links need the package
# sources present (only the filtered deps' node_modules were installed).
COPY --chown=worker:nodejs --parents packages/*/src ./
COPY --chown=worker:nodejs apps/worker-sandbox/src ./apps/worker-sandbox/src
COPY --chown=worker:nodejs apps/worker-sandbox/tsconfig.json ./apps/worker-sandbox/

# The scratch disk itself — a dedicated volume mounts here in compose so the
# staged bytes survive a container restart but stay off every other image.
# The workspace volume is a second one, apart from it: checkouts belong to
# per-caller uids and must never share a directory with the staged files.
# /runs is a third place, with no volume: a script run's throwaway
# directory (src/scripts.ts) lives there for the run and is removed with
# it, and whatever a crash leaves is removed at the next boot.
#
# The image's own install is finished, so the repository's pnpm is swapped
# here for the one a workspace gets (SANDBOX_PNPM_VERSION, at the top),
# while npm is still here to do it.
ARG SANDBOX_PNPM_VERSION
RUN mkdir -p /data /workspaces /runs && chown worker:nodejs /data && chmod 711 /workspaces /runs && \
    npm install -g --no-audit --no-fund pnpm@${SANDBOX_PNPM_VERSION} && rm -rf /root/.npm && \
    (cd / && test "$(pnpm --version)" = "${SANDBOX_PNPM_VERSION}") && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# No `USER worker` here, unlike every other stage: the entrypoint keeps the
# worker root so each caller's commands can be dropped to their own uid
# (see the script); SANDBOX_RUN_AS_WORKER=true drops to `worker` before the
# process starts, for a deployment that will never run anyone's commands.
COPY docker/sandbox-entrypoint.sh /usr/local/bin/sandbox-entrypoint
# The browser does not inherit that root: the worker starts Chromium through
# this launcher, which execs it as uid 1002 — an account that owns nothing,
# below every per-caller uid (src/browser-launch.ts).
COPY docker/sandbox-browser-launcher.sh /usr/local/bin/sandbox-browser-launcher
RUN chmod 755 /usr/local/bin/sandbox-entrypoint /usr/local/bin/sandbox-browser-launcher && \
    useradd -r -u 1002 -M -d /nonexistent -s /usr/sbin/nologin sandbox-browser

ARG GIT_COMMIT
ARG APP_VERSION
ENV NODE_ENV=production \
    GIT_COMMIT=${GIT_COMMIT} \
    APP_VERSION=${APP_VERSION} \
    SANDBOX_DATA_DIR=/data \
    SANDBOX_WORKSPACES_DIR=/workspaces \
    SANDBOX_RUNS_DIR=/runs \
    SANDBOX_PYTHON=/opt/sandbox-python/bin/python3 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    SANDBOX_BROWSER_LAUNCHER=/usr/local/bin/sandbox-browser-launcher

EXPOSE 8092

# The service's own unauthenticated liveness endpoint (everything else on
# the port requires the bearer key). The check exits as soon as it has its
# answer: one that merely returns keeps the process alive until the
# server closes the idle keep-alive connection, five seconds on, which is
# past the check's own timeout — every container then reads "unhealthy"
# however well it is.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.SANDBOX_WORKER_PORT || 8092) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--", "sandbox-entrypoint"]
# From the app's own directory, as pnpm would have run it: charts.ts finds
# the Mermaid bundle through this package's dependencies from the working
# directory. npm is gone from this image (its vendored dependencies carry
# open advisories and the worker never calls it); the pinned pnpm stays for
# a workspace's own commands.
WORKDIR /app/apps/worker-sandbox
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]

# Migration stage - runs migrations only
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS migrate
ARG PNPM_VERSION

WORKDIR /app

# Install pnpm
ARG DISTRO_REFRESH
RUN apk upgrade --no-cache && npm install -g pnpm@${PNPM_VERSION}

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY --parents apps/*/package.json packages/*/package.json ./
RUN pnpm install --frozen-lockfile --prod --no-optional --filter @renkei/db... && \
    rm -rf /root/.pnpm-store /root/.npm && \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/pnpm /usr/local/bin/pnpx

# Copy compiled migrations from builder stage
COPY --from=builder /app/packages/db/dist ./packages/db/dist

# The CJS bundle cannot resolve a script-relative default, so the migrations
# directory is set explicitly (see packages/db/scripts/build-migrations.js).
ENV MIGRATIONS_DIR=/app/packages/db/dist/migrations

# Run migrations
CMD ["node", "packages/db/dist/migrate.cjs"]
