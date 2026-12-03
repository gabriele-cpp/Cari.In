"""Cari.in hybrid review retriever and pretrained extractive QA reader."""

from contextlib import asynccontextmanager
import os
from pathlib import Path
import re
import hmac
from typing import Any

import torch
import psycopg
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from psycopg.rows import dict_row
from pydantic import BaseModel, Field
from rank_bm25 import BM25Okapi
from sentence_transformers import SentenceTransformer
from transformers import pipeline

MODEL_ID = "deepset/roberta-base-squad2"
RETRIEVER_ID = "skincare_minilm_custom"
ENCODER_PATH = Path(
    os.environ.get(
        "CUSTOM_ENCODER_PATH",
        Path(__file__).resolve().parents[1] / "models" / RETRIEVER_ID,
    )
)
RRF_K = 60
READER_TOP_K = 5
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
VM_API_KEY = os.environ.get("VM_API_KEY", "").strip()
qa_reader: Any = None
custom_encoder: Any = None


class ReviewInput(BaseModel):
    review_id: str
    text: str = Field(min_length=1, max_length=10000)
    rating: float | None = None


class ReaderRequest(BaseModel):
    question: str = Field(min_length=3, max_length=300)
    reviews: list[ReviewInput] = Field(min_length=1, max_length=100)


def tokenize_bm25(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.lower())


def rank_reviews(question: str, reviews: list[ReviewInput]) -> list[tuple[int, float]]:
    """Use the notebook's hybrid BM25 + custom dense RRF retriever."""
    if custom_encoder is None:
        raise HTTPException(status_code=503, detail="The custom skincare encoder is not loaded.")

    snippets = [review.text for review in reviews]
    tokenized_corpus = [tokenize_bm25(text) for text in snippets]
    bm25_scores = BM25Okapi(tokenized_corpus).get_scores(tokenize_bm25(question))
    bm25_ranked = sorted(enumerate(bm25_scores), key=lambda item: item[1], reverse=True)

    embeddings = custom_encoder.encode(
        [question, *snippets],
        convert_to_tensor=True,
        normalize_embeddings=True,
        show_progress_bar=False,
    )
    dense_scores = torch.matmul(embeddings[1:], embeddings[0])
    dense_ranked = sorted(
        enumerate(dense_scores.tolist()), key=lambda item: item[1], reverse=True
    )

    rrf_scores = {index: 0.0 for index in range(len(reviews))}
    for ranking in (bm25_ranked, dense_ranked):
        for rank_position, (index, _) in enumerate(ranking):
            rrf_scores[index] += 1.0 / (RRF_K + rank_position + 1)

    return sorted(rrf_scores.items(), key=lambda item: item[1], reverse=True)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global qa_reader, custom_encoder
    if not ENCODER_PATH.is_dir():
        raise RuntimeError(
            f"Custom encoder checkpoint not found at {ENCODER_PATH}. "
            "Copy the Colab skincare_minilm_custom folder there before starting this service."
        )

    device = "cuda" if torch.cuda.is_available() else "cpu"
    custom_encoder = SentenceTransformer(str(ENCODER_PATH), device=device)
    qa_reader = pipeline(
        "question-answering",
        model=MODEL_ID,
        tokenizer=MODEL_ID,
        device=0 if device == "cuda" else -1,
    )
    yield
    qa_reader = None
    custom_encoder = None


app = FastAPI(title="Cari.in hybrid retriever and pretrained reader", lifespan=lifespan)

CATALOG_PRODUCTS_SQL = """
    SELECT p.asin AS id, p.name, p.brand, p.category, p.price_idr AS price,
           p.size, p.image_url AS image, p.description,
           COALESCE(s.skin_types, ARRAY[]::text[]) AS skin_types,
           COALESCE(t.tags, ARRAY[]::text[]) AS tags,
           COALESCE(r.review_count, 0)::int AS review_count
    FROM products p
    LEFT JOIN (
        SELECT product_asin, array_agg(skin_type ORDER BY skin_type) AS skin_types
        FROM product_skin_types GROUP BY product_asin
    ) s ON s.product_asin = p.asin
    LEFT JOIN (
        SELECT product_asin, array_agg(tag ORDER BY tag) AS tags
        FROM product_tags GROUP BY product_asin
    ) t ON t.product_asin = p.asin
    LEFT JOIN (
        SELECT product_asin, COUNT(*) AS review_count
        FROM reviews GROUP BY product_asin
    ) r ON r.product_asin = p.asin
"""


def require_vm_api_key(x_api_key: str | None = Header(default=None)) -> None:
    if not VM_API_KEY:
        raise HTTPException(status_code=503, detail="The VM API key is not configured.")
    if not x_api_key or not hmac.compare_digest(x_api_key, VM_API_KEY):
        raise HTTPException(status_code=401, detail="Invalid API key.")


def open_database() -> psycopg.Connection:
    if not DATABASE_URL:
        raise HTTPException(status_code=503, detail="The product database is not configured.")
    try:
        return psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=5)
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail="The product database is unavailable.") from exc


@app.get("/health")
def health():
    ready = qa_reader is not None and custom_encoder is not None
    return {
        "status": "ready" if ready else "loading",
        "model": MODEL_ID,
        "retriever": RETRIEVER_ID,
    }


@app.get("/catalog/products", dependencies=[Depends(require_vm_api_key)])
def catalog_products(category: str | None = Query(default=None, max_length=40)):
    sql = CATALOG_PRODUCTS_SQL
    params: tuple[str, ...] = ()
    if category:
        sql += " WHERE lower(p.category) = lower(%s)"
        params = (category,)
    sql += " ORDER BY p.name"
    try:
        with open_database() as connection:
            rows = connection.execute(sql, params).fetchall()
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail="Could not query the product database.") from exc
    return {"total": len(rows), "products": rows}


@app.get("/catalog/products/{asin}", dependencies=[Depends(require_vm_api_key)])
def catalog_product(asin: str):
    try:
        with open_database() as connection:
            product = connection.execute(
                CATALOG_PRODUCTS_SQL + " WHERE p.asin = %s",
                (asin,),
            ).fetchone()
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail="Could not query the product database.") from exc
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found.")
    return {"product": product}


@app.get("/catalog/products/{asin}/reviews", dependencies=[Depends(require_vm_api_key)])
def catalog_reviews(asin: str):
    sql = """
        SELECT r.review_id, r.review_text AS text, r.rating
        FROM reviews r
        JOIN products p ON p.asin = r.product_asin
        WHERE p.asin = %s
        ORDER BY r.review_id
    """
    try:
        with open_database() as connection:
            product = connection.execute("SELECT 1 FROM products WHERE asin = %s", (asin,)).fetchone()
            if product is None:
                raise HTTPException(status_code=404, detail="Product not found.")
            rows = connection.execute(sql, (asin,)).fetchall()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail="Could not query product reviews.") from exc
    return {"reviews": rows}


@app.post("/answer", dependencies=[Depends(require_vm_api_key)])
def answer(request: ReaderRequest):
    if qa_reader is None:
        raise HTTPException(status_code=503, detail="Reader model is still loading.")

    retrieved = rank_reviews(request.question, request.reviews)[:READER_TOP_K]
    ranked: list[dict[str, Any]] = []
    for review_index, retrieval_score in retrieved:
        review = request.reviews[review_index]
        prediction = qa_reader(
            question=request.question,
            context=review.text,
            handle_impossible_answer=True,
        )
        extracted = str(prediction.get("answer", "")).strip()
        start = int(prediction.get("start", 0))
        end = int(prediction.get("end", 0))
        score = float(prediction.get("score", 0.0))
        ranked.append(
            {
                "review_id": review.review_id,
                "text": review.text,
                "rating": review.rating,
                "answer_start": start if extracted else None,
                "answer_end": end if extracted else None,
                "score": score,
                "retrieval_score": retrieval_score,
                "answer": extracted or None,
            }
        )

    ranked.sort(key=lambda item: item["score"], reverse=True)
    best = ranked[0]
    answerable = bool(best["answer"])
    evidence = [{key: value for key, value in item.items() if key != "answer"} for item in ranked]

    return {
        "answerable": answerable,
        "answer": best["answer"] if answerable else None,
        "confidence": best["score"] if answerable else 0.0,
        "evidence": evidence,
    }
