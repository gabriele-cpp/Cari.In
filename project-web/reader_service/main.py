"""Cari.in hybrid review retriever and pretrained extractive QA reader."""

from contextlib import asynccontextmanager
import os
from pathlib import Path
import re
from typing import Any

import torch
from fastapi import FastAPI, HTTPException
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


@app.get("/health")
def health():
    ready = qa_reader is not None and custom_encoder is not None
    return {
        "status": "ready" if ready else "loading",
        "model": MODEL_ID,
        "retriever": RETRIEVER_ID,
    }


@app.post("/answer")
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
