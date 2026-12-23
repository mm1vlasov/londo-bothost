FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /usr/src/app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
COPY package.json package-lock.json ./
COPY londo-site-main/package.json londo-site-main/
COPY londo-bot-main/package.json londo-bot-main/
RUN npm ci --prefer-offline --no-audit --no-fund
COPY londo-site-main/ londo-site-main/
COPY scripts/package-runtime.mjs scripts/
ENV FAMQ_CONTAINER_BUILD=1
RUN npm run build && node scripts/package-runtime.mjs /opt/runtime

FROM base AS runtime
COPY --from=build --chown=node:node /opt/runtime/ ./
# Bot-only changes reuse the web build and packaged dependencies.
COPY --chown=node:node main.mjs ./
COPY --chown=node:node londo-bot-main/package.json londo-bot-main/tsconfig.json londo-bot-main/
COPY --chown=node:node londo-bot-main/src/ londo-bot-main/src/
COPY --chown=node:node londo-bot-main/assets/ londo-bot-main/assets/
COPY --chown=node:node londo-bot-main/data/ londo-bot-main/data/
USER node
ENV NODE_ENV=production LONDO_SITE_HOST=0.0.0.0
ENV LEGEND_ROLE_ID=1439931894593617940 ELITE_ROLE_ID=1582856035088076961
EXPOSE 3000
CMD ["node", "main.mjs"]
