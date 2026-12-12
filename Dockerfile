# Stage 1: Build do Frontend React + Vite
FROM node:20-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Runtime Python leve compatível com Hugging Face Spaces (UID 1000 + porta 7860), Render e Docker Compose
FROM python:3.11-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MALLOC_ARENA_MAX=2 \
    HOST=0.0.0.0 \
    PORT=7860 \
    FLIGHT_MONITOR_DATA_DIR=/app/data

# Hugging Face Spaces exige execução com usuário não-root UID 1000
RUN useradd -m -u 1000 user

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=user:user *.py config.json ./
COPY --chown=user:user providers/ ./providers/
COPY --chown=user:user notifiers/ ./notifiers/
COPY --chown=user:user templates/ ./templates/
COPY --from=frontend-builder --chown=user:user /app/static ./static

RUN mkdir -p /app/data && chown -R user:user /app

USER user

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"7860\")}/healthz', timeout=3)" || exit 1

CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-7860}"]
