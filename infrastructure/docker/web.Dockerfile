FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.28.1 --activate
WORKDIR /app

FROM base AS dependencies
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/public-web/package.json apps/public-web/package.json
RUN pnpm install --frozen-lockfile --filter @castouri/public-web...

FROM dependencies AS build
COPY apps/public-web apps/public-web
RUN pnpm --filter @castouri/public-web build \
    && pnpm deploy --legacy --filter @castouri/public-web --prod /app/deploy

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/deploy ./
EXPOSE 3000
CMD ["pnpm", "start"]
