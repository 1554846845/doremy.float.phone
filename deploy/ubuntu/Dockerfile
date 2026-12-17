FROM node:24-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /phone
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --include=dev
COPY . .
ENV NEXT_PUBLIC_SELF_HOSTED_MODE=true PHONE_BUILD_CPUS=1 NODE_OPTIONS=--max-old-space-size=4096
RUN npm run build

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /phone
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_SELF_HOSTED_MODE=true
COPY --from=build --chown=node:node /phone /phone
USER node
CMD ["node","scripts/local-next-server.mjs","--prod","--host","127.0.0.1","--port","3001"]
