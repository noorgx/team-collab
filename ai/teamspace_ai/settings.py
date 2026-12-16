import os

DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://teamspace:teamspace@127.0.0.1:54530/teamspace")
REDIS_URL = os.environ.get("REDIS_URL", "redis://127.0.0.1:63840")
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11450")
EMBED_MODEL = os.environ.get("EMBED_MODEL", "qwen3-embedding:0.6b")
CHAT_MODEL = os.environ.get("CHAT_MODEL", "qwen3.5:4b")
# PROVIDERS=cloud: summaries by Claude (ANTHROPIC_API_KEY); embeddings stay on the local model.
PROVIDERS = os.environ.get("PROVIDERS", "local")
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-haiku-5-5")
