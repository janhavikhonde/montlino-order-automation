FROM node:24-bookworm-slim
WORKDIR /app
COPY engine.cjs server.cjs invoice.cjs ./
USER node
ENV HOST=0.0.0.0 PORT=8080 MODE=simulation DB_PATH=/data/montlino.sqlite
EXPOSE 8080
CMD ["node","server.cjs"]
