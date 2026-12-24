# The official images with the newest system packages: Alpine often has a fix weeks before they are rebuilt.
# Docker keeps old layers, so an update needs `docker compose build --pull --no-cache`.
FROM postgres:17-alpine AS postgres
RUN apk upgrade --no-cache

FROM redis:7.4-alpine AS redis
RUN apk upgrade --no-cache

FROM nginx:1.31-alpine AS nginx
RUN apk upgrade --no-cache
