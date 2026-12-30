# Built from the repository root: see deploy/docker-compose.yml

FROM node:22-alpine AS frontend
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim AS app
WORKDIR /srv
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
RUN useradd --system whiteboard && mkdir /data && chown whiteboard /data
USER whiteboard
ENV WHITEBOARD_DB=/data/whiteboard.db
CMD ["python", "cluster.py", "--workers", "4"]

FROM nginx:1.27-alpine AS web
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=frontend /src/dist /usr/share/nginx/html
