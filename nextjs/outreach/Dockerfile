FROM node:24-slim AS builder
WORKDIR /src

COPY outreach/job-package.json ./package.json
RUN npm install --no-audit --no-fund

COPY data/siteData.ts ./data/siteData.ts
COPY lib/inquiries/supabase-fetch.ts ./lib/inquiries/supabase-fetch.ts
COPY lib/outreach/ ./lib/outreach/
COPY outreach/reoon.ts ./outreach/reoon.ts
COPY outreach/verify-emails.ts ./outreach/verify-emails.ts
COPY outreach/scheduled-send.ts ./outreach/scheduled-send.ts

RUN npx esbuild outreach/scheduled-send.ts \
      --bundle --platform=node --format=esm --target=node24 \
      --packages=external \
      --alias:@/data/siteData=./data/siteData.ts \
      --outfile=dist/scheduled-send.mjs && \
    npx esbuild outreach/verify-emails.ts \
      --bundle --platform=node --format=esm --target=node24 \
      --packages=external \
      --alias:@/data/siteData=./data/siteData.ts \
      --outfile=dist/verify-emails.mjs && \
    npm prune --omit=dev

FROM node:24-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /src/package.json ./package.json
COPY --from=builder /src/node_modules ./node_modules
COPY --from=builder /src/dist ./dist

USER node
ENTRYPOINT ["node"]
CMD ["dist/scheduled-send.mjs"]
