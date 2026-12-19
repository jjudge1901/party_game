FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node . .
RUN mkdir -p /data && chown -R node:node /app /data && sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
EXPOSE 3000
# Runtime volumes mount root-owned; entrypoint chowns DATA_DIR then drops to non-root node user.
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "server/index.js"]
