"""Idempotent background ingestion worker consuming Redis job queue with dead-letter recovery."""
import json
import logging
import signal
import sys
import time

import redis

from .config import settings
from .pipeline import vector_index
from .schemas import IngestDocumentRequest

logging.basicConfig(
    level=logging.INFO,
    format='{"level":"%(levelname)s","service":"agentsphere-worker","msg":"%(message)s"}',
)
logger = logging.getLogger("agentsphere-worker")

QUEUE_KEY = "agentsphere:jobs:ingest"
DLQ_KEY = "agentsphere:jobs:ingest:dlq"
DONE_SET = "agentsphere:jobs:ingest:completed"

_running = True


def _handle_stop(signum: int, _frame: object) -> None:
    global _running
    logger.info("shutdown_signal=%s", signum)
    _running = False


def run_worker() -> None:
    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)

    client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    logger.info("worker_started queue=%s", QUEUE_KEY)

    while _running:
        try:
            item = client.blpop(QUEUE_KEY, timeout=2)
            if not item:
                continue
            _, raw_payload = item
            job = json.loads(raw_payload)
            job_id = str(job.get("idempotency_key") or job.get("document_id"))
            if client.sismember(DONE_SET, job_id):
                logger.info("duplicate_job_skipped id=%s", job_id)
                continue

            req = IngestDocumentRequest(**job["payload"])
            result = vector_index.upsert_document(req)
            client.sadd(DONE_SET, job_id)
            logger.info(
                "job_indexed id=%s tenant=%s chunks=%d",
                job_id,
                result.tenant_id,
                result.chunk_count,
            )
        except redis.RedisError as err:
            logger.warning("redis_unavailable error=%s", str(err))
            time.sleep(3)
        except Exception as exc:  # noqa: BLE001
            logger.error("job_failed error=%s", str(exc))
            try:
                client.rpush(DLQ_KEY, json.dumps({"error": str(exc), "ts": time.time()}))
            except redis.RedisError:
                pass

    logger.info("worker_stopped")
    sys.exit(0)


if __name__ == "__main__":
    run_worker()
