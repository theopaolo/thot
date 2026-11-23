FROM node:26.11.1-bookworm-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm à la version de packageManager. devEngines.runtime fait échouer l'installation
# si l'image ne porte pas la version de Node épinglée.
RUN npm install -g "$(node -p 'require("./package.json").packageManager')" \
  && pnpm install --frozen-lockfile
COPY vite.config.ts tsconfig.json ./
COPY src/ src/
COPY static/css/ static/css/
COPY static/fonts/ static/fonts/
RUN pnpm exec vp build
# Une installation --prod par-dessus la complète garde les dépendances de développement.
RUN rm -rf node_modules && pnpm install --frozen-lockfile --prod

FROM node:26.11.1-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils util-linux \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
COPY --from=build /app/node_modules/ node_modules/
COPY migrations/ migrations/
COPY src/ src/
COPY static/ static/
COPY --from=build /app/static/dist/ static/dist/
RUN mkdir -p data/tmp /sauvegardes && chmod 700 data data/tmp \
  && chown -R node:node data /sauvegardes

ENV THOT_HOST=0.0.0.0 THOT_PORT=8000 THOT_DATA_DIR=/app/data
ENV TMPDIR=/app/data/tmp SQLITE_TMPDIR=/app/data/tmp
VOLUME /app/data
EXPOSE 8000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.THOT_PORT||8000}/healthz`).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "src/main.ts"]
