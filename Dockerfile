# ---- Build stage ----
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json yarn.lock ./
RUN corepack enable && yarn install --frozen-lockfile

COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY prisma.users.config.ts prisma.docs.config.ts ./
COPY prisma ./prisma
COPY src ./src

RUN yarn contract:emit && yarn build

# ---- Production stage ----
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json yarn.lock ./
RUN corepack enable && yarn install --frozen-lockfile --production

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY prisma.users.config.ts prisma.docs.config.ts ./

EXPOSE 8080
CMD ["node", "dist/main.js"]
