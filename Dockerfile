# BuildKit selects only the runtime for the actual target platform.
FROM node:22-bookworm-slim AS runtime-arm
FROM node:24-alpine AS runtime-amd64
FROM runtime-amd64 AS runtime-arm64
FROM runtime-${TARGETARCH} AS bridge
RUN if command -v apk >/dev/null; then apk add --no-cache openssl; else apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*; fi
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY src/ src/
COPY web/ web/
RUN chmod -R a+rX /app
ENV NODE_ENV=production DATA_DIR=/data PANEL_PORT=8100
USER node
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.PANEL_PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","src/server.mjs"]
