# Playwright base image ships Chromium for site QA and contact-form automation.
FROM mcr.microsoft.com/playwright:v1.50.0-noble
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm install --no-save playwright@1.50.0
COPY src ./src
RUN mkdir -p /app/data && chown -R pwuser /app/data
USER pwuser
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--no-warnings", "src/server/index.js"]
