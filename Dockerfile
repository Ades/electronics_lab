# Azure image (deploy-azure.sh): one Node process serves the static site and the progress API
# (server/server.js with STATIC_ROOT). DATABASE_URL comes from an App Service setting, not the image.
FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev && npm cache clean --force
COPY server/server.js server/
COPY index.html site/
COPY css site/css
COPY js site/js
ENV NODE_ENV=production STATIC_ROOT=/app/site PORT=8080 TZ=Europe/Stockholm
EXPOSE 8080
USER node
CMD ["node", "server/server.js"]
