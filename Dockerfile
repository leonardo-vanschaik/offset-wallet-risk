FROM node:24-alpine
WORKDIR /service
COPY --chown=node:node package.json sample.json risk.js data.js server.js ./
COPY --chown=node:node public ./public
COPY --chown=node:node media/demo.mp4 media/demo.vtt ./media/
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]
