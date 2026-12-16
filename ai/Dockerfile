FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --extra cloud
COPY teamspace_ai ./teamspace_ai
RUN useradd -r app && chown -R app /app
USER app
ENV PATH=/app/.venv/bin:$PATH
CMD ["uvicorn", "teamspace_ai.api:app", "--host", "0.0.0.0", "--port", "8031"]
