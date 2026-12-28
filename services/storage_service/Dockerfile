FROM python:3.12-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq5 \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /usr/local/lib/python3.12/site-packages /usr/local/lib/python3.12/site-packages
COPY --from=builder /usr/local/bin /usr/local/bin

COPY . .

RUN USE_SQLITE_FOR_TESTS=1 python manage.py collectstatic --noinput

RUN adduser --disabled-password --gecos "" neuroread && \
    chown -R neuroread:neuroread /app

USER neuroread

EXPOSE 8001

CMD ["gunicorn", "storage_project.wsgi:application", "--bind", "0.0.0.0:8001", "--workers", "2", "--timeout", "60"]
