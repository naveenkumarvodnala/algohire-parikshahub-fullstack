FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --maxsockets=5 --fetch-timeout=45000
COPY . .
RUN npm run build
RUN npm run build:web
CMD ["node","dist/services/api/src/index.js"]
