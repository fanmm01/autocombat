FROM node:22-bookworm-slim AS frontends
WORKDIR /app
COPY frontend/package*.json /app/frontend/
COPY webgal-adv/engine/package*.json /app/webgal-adv/engine/
COPY webgal-adv/engine/packages/parser/package.json /app/webgal-adv/engine/packages/parser/package.json
COPY webgal-adv/engine/packages/webgal/package.json /app/webgal-adv/engine/packages/webgal/package.json
RUN npm --prefix frontend ci --no-audit --no-fund && npm --prefix webgal-adv/engine ci --no-audit --no-fund
COPY frontend/ /app/frontend/
COPY webgal-adv/ /app/webgal-adv/
COPY ["docs/游戏总机制.md", "/app/docs/游戏总机制.md"]
COPY scripts/build_frontends.cjs /app/scripts/build_frontends.cjs
COPY scripts/build/ /app/scripts/build/
RUN npm --prefix frontend run build

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8889 \
    TCP_PORT=8892 \
    AUTOCOMBAT_TRUST_WX_CLOUD_HEADERS=1 \
    AUTOCOMBAT_DB_SYNC_PEER=https://xingxu-fz.fun \
    AUTOCOMBAT_RUNTIME_DIR=/data/.ui-runtime

WORKDIR /app

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY VERSION /app/VERSION
COPY backend/ /app/backend/
COPY scripts/merge_backend.py /app/scripts/merge_backend.py
COPY scripts/build/ /app/scripts/build/
COPY --from=frontends /app/frontend/dist/ /app/frontend/dist/
COPY frontend/public/ /app/frontend/public/
COPY story-projects/ /app/story-projects/

RUN python /app/scripts/merge_backend.py && mkdir -p /data/.ui-runtime

EXPOSE 8889

CMD ["sh", "-c", "exec python /app/backend/autocombat_backend.py --host 0.0.0.0 --port ${PORT:-8889} --tcp-port ${TCP_PORT:-8892}"]
