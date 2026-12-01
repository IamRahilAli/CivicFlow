# Build the frontend and generate the Prisma client for the target platform.
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig*.json vite.config.ts index.html ./
COPY src ./src
RUN VITE_API_BASE_URL=/api/v1 npm run build
COPY server ./server

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production SERVE_FRONTEND=true API_PORT=4000
WORKDIR /app
COPY --from=build /app /app
RUN useradd --system --uid 10001 civicflow && chown -R civicflow:civicflow /app
USER civicflow
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node server/index.js"]
