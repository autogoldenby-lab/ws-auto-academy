FROM node:22-alpine

WORKDIR /app

COPY westauto-academy-app/package.json ./westauto-academy-app/package.json

WORKDIR /app/westauto-academy-app

RUN npm install --omit=dev

WORKDIR /app

COPY westauto-academy-app ./westauto-academy-app
COPY westauto-gitbook ./westauto-gitbook

WORKDIR /app/westauto-academy-app

ENV PORT=4173
ENV CONTENT_DIR=/app/westauto-gitbook

EXPOSE 4173

CMD ["node", "server.js"]

