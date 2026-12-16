# ---- Fleet Management System API ----

FROM node:22-bookworm-slim AS deps

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci --omit=dev


FROM node:22-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

# LibreOffice (writer only, no GUI) turns Word uploads into PDF in the Document
# Centre. Liberation and Carlito/Caladea fonts keep Arial/Times/Calibri/Cambria
# documents laid out as they were in Word.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates tini \
       libreoffice-writer-nogui fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN mkdir -p uploads \
    && chown -R node:node /app

USER node

EXPOSE 4000

HEALTHCHECK --interval=30s \
  --timeout=5s \
  --start-period=20s \
  --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]

CMD ["node", "src/index.js"]
