FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.1 --activate
WORKDIR /app

FROM base AS dependencies
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY services/workers/package.json services/workers/package.json
RUN pnpm install --frozen-lockfile --filter @castouri/api...

FROM dependencies AS build
COPY apps/api apps/api
COPY prisma prisma
RUN pnpm --filter @castouri/api db:generate \
    && pnpm --filter @castouri/api build \
    && pnpm deploy --legacy --filter @castouri/api --prod /app/deploy

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/deploy ./
EXPOSE 3001
CMD ["node", "dist/src/main.js"]
