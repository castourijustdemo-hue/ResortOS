FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.1 --activate
WORKDIR /app

FROM base AS dependencies
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY services/workers/package.json services/workers/package.json
RUN pnpm install --frozen-lockfile --filter @castouri/worker...

FROM dependencies AS build
COPY services/workers services/workers
RUN pnpm --filter @castouri/worker build \
    && pnpm deploy --legacy --filter @castouri/worker --prod /app/deploy

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/deploy ./
CMD ["node", "dist/index.js"]
