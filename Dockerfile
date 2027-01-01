# Three parts: the frontend build, `app` (the workers) and `web` (nginx). See compose.yaml.

FROM node:22-slim AS frontend
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim AS app
ENV PYTHONUNBUFFERED=1 WHITEBOARD_DB=/data/whiteboard.db
WORKDIR /srv
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/cluster.py ./
COPY backend/app ./app
# a new volume takes its owner from here
RUN useradd --system whiteboard && mkdir /data && chown whiteboard /data
USER whiteboard
EXPOSE 8001-8004
CMD ["python", "cluster.py", "--host", "0.0.0.0", "--workers", "4", "--trust", "10.77.0.0/24"]

FROM nginx:stable AS web
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=frontend /src/dist /usr/share/nginx/html
