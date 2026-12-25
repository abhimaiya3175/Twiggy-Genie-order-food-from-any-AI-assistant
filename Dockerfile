FROM node:24-bookworm-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.json ./
COPY apps/ apps/
COPY packages/ packages/
COPY lib/ lib/
COPY scripts/check-env.ts scripts/check-env.ts
RUN pnpm install --frozen-lockfile
ENV NODE_ENV=production BIND_ADDRESS=::
USER node
CMD ["node","--import","tsx","apps/service.ts"]
