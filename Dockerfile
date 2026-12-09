FROM node:22-alpine

WORKDIR /app

COPY sector-zero/package.json sector-zero/package-lock.json* ./
RUN npm install --omit=dev

COPY sector-zero/public ./public
COPY sector-zero/server ./server
COPY sector-zero/shared ./shared

RUN mkdir -p /app/data && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=7860

EXPOSE 7860

CMD ["npm", "start"]
