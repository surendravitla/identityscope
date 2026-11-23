# Scheduled report runner. Mount your configuration at /config and an output folder at /data.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY scripts ./scripts
COPY reports ./reports
COPY src ./src
RUN npm ci --ignore-scripts && npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY reports ./reports
USER node
VOLUME ["/config", "/data"]
ENTRYPOINT ["node", "/app/dist/node/cli.js"]
CMD ["schedule", "/config/schedules.yaml"]
