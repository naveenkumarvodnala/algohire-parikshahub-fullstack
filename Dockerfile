FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
COPY services ./services
COPY workers ./workers
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts
COPY tests ./tests
COPY tsconfig.base.json ./
RUN npm install --no-audit --no-fund
CMD ["npm","run","build"]
