# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /usr/src/app
ENV NEXT_TELEMETRY_DISABLED=1

# Keep temporary packages, the npm download cache and compiler caches out of the runtime image.
RUN --mount=type=bind,source=.,target=/src \
    --mount=type=tmpfs,target=/opt/famq-build \
    --mount=type=secret,id=registry_ca \
    set -eu; \
    if [ -f /run/secrets/registry_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/registry_ca; fi; \
    cd /opt/famq-build; \
    cp /src/package*.json /src/main.mjs .; \
    cp -R /src/londo-site-main /src/londo-bot-main .; \
    export npm_config_cache=/opt/famq-build/.npm; \
    npm ci --no-audit --no-fund; \
    export FAMQ_CONTAINER_BUILD=1; \
    npm run build; \
    node /src/scripts/package-runtime.mjs /usr/src/app; \
    chown -R node:node /usr/src/app

USER node
ENV NODE_ENV=production LONDO_SITE_HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "main.mjs"]
