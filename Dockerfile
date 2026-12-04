FROM node:22-alpine AS build
ARG SITE_BASE=
ARG SITE_ORIGIN=https://bytewave.consultancy
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tools ./tools
COPY src ./src
COPY public/assets ./public/assets
COPY public/content ./public/content
RUN SITE_BASE=$SITE_BASE SITE_ORIGIN=$SITE_ORIGIN node tools/build.js && SITE_ORIGIN=$SITE_ORIGIN node tools/sitemap.js

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S bywc && adduser -S bywc -G bywc
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY server ./server
COPY --from=build /app/public ./public
COPY deploy/docker-entrypoint.sh /entrypoint.sh
RUN mkdir -p /data /srv/site && chown -R bywc:bywc /data /srv /app && chmod +x /entrypoint.sh
USER bywc
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=4s --start-period=12s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "server/index.js"]
