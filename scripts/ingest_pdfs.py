import hashlib
import json
import os
import random
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from dotenv import load_dotenv
from langchain_community.document_loaders import PyPDFLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIRECTORY = PROJECT_ROOT / "data"
BATCH_SIZE = 16


def build_chunks(data_directory: Path) -> list[dict[str, object]]:
    pdf_files = sorted(data_directory.rglob("*.pdf"))
    if not pdf_files:
        raise FileNotFoundError(f"No PDF files found under {data_directory}.")

    splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=200)
    chunks: list[dict[str, object]] = []

    for pdf_path in pdf_files:
        source = pdf_path.relative_to(data_directory).as_posix()
        for document in PyPDFLoader(str(pdf_path)).load():
            page = int(document.metadata.get("page", 0)) + 1
            document.metadata.update({"source_file": source, "page": page})
            page_chunks = splitter.split_documents([document])

            for chunk_index, chunk in enumerate(page_chunks):
                text = chunk.page_content.strip()
                if not text:
                    continue
                chunk_id = hashlib.sha256(
                    f"{source}\0{page}\0{chunk_index}\0{text}".encode("utf-8")
                ).hexdigest()
                chunks.append(
                    {
                        "id": chunk_id,
                        "text": text,
                        "source": source,
                        "page": page,
                        "chunkIndex": chunk_index,
                    }
                )

    if not chunks:
        raise ValueError(f"No extractable text found in PDFs under {data_directory}.")
    return chunks


def send_batch(
    worker_url: str,
    ingest_token: str,
    chunks: list[dict[str, object]],
    max_attempts: int = 4,
) -> int:
    request = Request(
        f"{worker_url.rstrip('/')}/api/ingest",
        data=json.dumps({"chunks": chunks}).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {ingest_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    for attempt in range(max_attempts):
        try:
            with urlopen(request, timeout=90) as response:
                result = json.loads(response.read().decode("utf-8"))
            break
        except HTTPError as error:
            retryable = error.code in {408, 429, 500, 502, 503, 504}
            retry_after = error.headers.get("Retry-After")
            error.close()
            if not retryable or attempt + 1 == max_attempts:
                raise RuntimeError(
                    f"Worker rejected an ingestion batch (HTTP {error.code}); "
                    f"batch remains safe to retry because chunk IDs are deterministic."
                ) from error
            delay = min(30.0, float(retry_after)) if retry_after and retry_after.isdigit() else min(
                30.0, 2**attempt + random.uniform(0, 0.5)
            )
            print(f"Transient HTTP {error.code}; retrying batch in {delay:.1f}s.", flush=True)
            time.sleep(delay)
        except URLError as error:
            if attempt + 1 == max_attempts:
                raise RuntimeError("Could not reach the Cloudflare Worker ingestion endpoint after retries.") from error
            delay = min(30.0, 2**attempt + random.uniform(0, 0.5))
            print(f"Temporary ingestion connection failure; retrying batch in {delay:.1f}s.", flush=True)
            time.sleep(delay)
    else:
        raise RuntimeError("Ingestion retry attempts were exhausted.")

    accepted = result.get("accepted")
    if accepted != len(chunks):
        raise RuntimeError("Worker response did not confirm the entire ingestion batch.")
    return accepted


def main() -> None:
    load_dotenv(PROJECT_ROOT / ".env")
    worker_url = os.getenv("CLOUDFLARE_WORKER_URL")
    ingest_token = os.getenv("CLOUDFLARE_INGEST_TOKEN")
    if not worker_url or not ingest_token:
        raise RuntimeError(
            "Set CLOUDFLARE_WORKER_URL and CLOUDFLARE_INGEST_TOKEN in the project .env file."
        )

    chunks = build_chunks(DATA_DIRECTORY)
    print(f"Prepared {len(chunks)} chunks from PDFs in {DATA_DIRECTORY}.")
    failed_batch: int | None = None
    for offset in range(0, len(chunks), BATCH_SIZE):
        batch = chunks[offset : offset + BATCH_SIZE]
        try:
            accepted = send_batch(worker_url, ingest_token, batch)
        except RuntimeError:
            failed_batch = offset // BATCH_SIZE
            print(
                f"Stopped at batch {failed_batch + 1}. Earlier batches are already indexed; "
                "rerunning is safe because chunk IDs are deterministic and upserts are idempotent.",
                flush=True,
            )
            raise
        print(f"Uploaded {accepted} chunks ({min(offset + accepted, len(chunks))}/{len(chunks)}).")
    print("Ingestion submitted. Vectorize may take a few seconds before vectors are searchable.")


if __name__ == "__main__":
    main()
