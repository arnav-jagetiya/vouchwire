FROM node:24-alpine

RUN apk add --no-cache openssl curl

WORKDIR /app
COPY package.json server.mjs ./

EXPOSE 443
CMD ["node", "server.mjs"]
