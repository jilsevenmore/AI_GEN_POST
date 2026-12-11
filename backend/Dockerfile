# syntax=docker/dockerfile:1
# ---- Builder: install dependencies into an isolated venv ----
FROM python:3.12-slim AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /app

# build-essential/libpq-dev only cover any sdist fallback during install;
# they are not copied into the runtime image.
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential libpq-dev \
    && rm -rf /var/lib/apt/lists/*

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt .

# CPU-only torch first, so sentence-transformers does not pull the multi-GB
# CUDA build from PyPI. requirements.txt leaves torch unpinned, so pip keeps
# this wheel. Bump both together if sentence-transformers is upgraded.
RUN pip install --upgrade pip \
    && pip install torch==2.5.1+cpu --index-url https://download.pytorch.org/whl/cpu \
    && pip install -r requirements.txt

# ---- Runtime ----
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    LOG_DIR=/app/logs

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv

# Only the application code + migrations are needed at runtime.
# backend/.env is injected by Compose (env_file), never baked into the image.
COPY app ./app
COPY alembic ./alembic
COPY alembic.ini docker-entrypoint.sh ./

RUN useradd --create-home appuser \
    && mkdir -p /app/logs \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=5s --retries=5 --start-period=60s \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health', timeout=4)"

ENTRYPOINT ["sh", "/app/docker-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
