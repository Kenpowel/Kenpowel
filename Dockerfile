FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-inter fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production PULSE7_DATA_DIR=/data PORT=3456
VOLUME /data
EXPOSE 3456
CMD ["node", "--no-warnings", "dist/server/web.js"]
