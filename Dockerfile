FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
  ffmpeg \
  fontconfig \
  fonts-dejavu-core \
  fonts-noto-core \
  python3 \
  ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV DATA_DIR=/app/data
ENV PORT=3000
EXPOSE 3000

RUN mkdir -p /app/data
VOLUME ["/app/data"]

CMD ["npm", "run", "start"]
