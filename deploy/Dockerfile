# syntax=docker/dockerfile:1

# One image, several roles. The role is the container command: api | worker | migrate | check.
# Build from the repository root:
#   docker build -f deploy/Dockerfile -t skillcdn .
#
# Never pass secrets through ARG or ENV: they end up in image history.
# If a build ever needs a credential, use a BuildKit secret mount.

# The base of both stages, named once, by its version and by its digest (ADR-0162): the digest is
# what is built from, whatever the tag means later, and the version is there for whoever reads
# this and for Dependabot, which moves both together when a new version of this major is out.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base

FROM base AS build
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    DO_NOT_TRACK=1 \
    TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# Dependency layer: invalidated only when the lockfile or workspace settings change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch

COPY . .
# The few files of .git that .dockerignore lets through say which commit this is, and the last
# step of this stage reads them from the build context. They do not stay in the tree: what finds
# .git there takes the tree for a whole checkout, as the build of the pages does, which then
# fails on every link to a file the context left out.
RUN rm -rf .git
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --offline
RUN pnpm turbo run build --filter=@skillcdn/server... --filter=@skillcdn/web...

# Self-contained production tree: built output plus production dependencies only.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm --filter=@skillcdn/server --prod deploy /out

# What the server of the image says of itself (ADR-0134). The release workflow names the release
# with VERSION. A build that names none says the version of the packages with the commit it is
# built from (1.2.3+abc1234), read from the build context as it was given, or 1.2.3+source when
# the context does not say which. Declared after the build, so that naming a version rebuilds
# nothing.
ARG VERSION=
RUN --mount=type=bind,target=/checkout \
    cd /checkout && node /repo/apps/server/dist/print-image-version.js "${VERSION}" > /out/version

FROM base AS runtime
LABEL org.opencontainers.image.title="SkillCDN server" \
      org.opencontainers.image.source="https://github.com/skillcdn/skillcdn" \
      org.opencontainers.image.licenses="Apache-2.0"
ENV NODE_ENV=production
WORKDIR /app
# The files stay root's: the server only reads them, and its user (below) can change none of them.
COPY --from=build /out ./
# The web UI is static files next to the server. Unset WEB_ROOT to run without it.
COPY --from=build /repo/apps/web/dist ./web
# What the image is distributed under, and what it carries of others: the notices travel with it.
COPY --from=build /repo/LICENSE /repo/NOTICE /repo/THIRD-PARTY-NOTICES.md /repo/TRADEMARKS.md ./
ENV WEB_ROOT=/app/web
# What the build stage wrote for the server to say of itself (the MCP server info, the user agent
# of its calls). A deployment that sets SERVER_VERSION says that instead.
ENV SERVER_VERSION_FILE=/app/version
# Where the compose bundle mounts the packs of a deployment's directory. A volume first mounted
# here takes this directory's owner, so that an installation that keeps the packs published to
# it in a volume of its own needs nobody to set who may write it (deploy/compose.publish.yaml).
RUN mkdir /packs && chown node:node /packs
USER node
EXPOSE 11188
ENTRYPOINT ["node", "--enable-source-maps", "dist/main.js"]
CMD ["api"]
