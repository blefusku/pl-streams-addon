FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY static ./static
ENV NODE_ENV=production DATA_DIR=/data
RUN mkdir /data && chown node /data
USER node
EXPOSE 7000
CMD ["node", "src/server.ts"]
