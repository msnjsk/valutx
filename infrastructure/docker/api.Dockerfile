# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /repo
RUN npm install --global pnpm@10.33.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages packages
COPY apps/api apps/api
RUN pnpm install --frozen-lockfile --filter "@vaultx/api..."
# The filter's trailing dots also build the workspace packages the API depends on.
RUN pnpm --filter @vaultx/api db:generate && pnpm --filter "@vaultx/api..." run build

# Applies database migrations, then exits. Has the Prisma CLI and the owner's credentials; the API
# image has neither.
FROM build AS migrate
RUN apk upgrade --no-cache
WORKDIR /repo/apps/api
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM build AS bundle
# The Prisma CLI is an optional peer of @prisma/client, so --prod keeps it. The API does not use it.
RUN pnpm --filter @vaultx/api deploy --prod --legacy /out && rm -rf /out/src /out/test /out/prisma \
  && cd /out/node_modules/.pnpm && rm -rf prisma@* @prisma+engines@* @prisma+studio-core@*

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Not needed to run, and one more thing that can have holes.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
  /usr/local/bin/yarn* /opt/yarn*
COPY --from=bundle /out ./
# A new volume takes over the owner. Nothing else is writable.
RUN mkdir /data && chown node:node /data && chmod 700 /data
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s \
  CMD wget -qO /dev/null http://127.0.0.1:4000/api/v1/health/live || exit 1
CMD ["node", "dist/main.js"]
