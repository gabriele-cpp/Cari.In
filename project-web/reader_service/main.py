"""Local pretrained extractive QA reader for Cari.in."""

from contextlib import asynccontextmanager
from typing import Any

import torch
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from transformers import pipeline

MODEL_ID = "deepset/roberta-base-squad2"
qa_reader: Any = None


class ReviewInput(BaseModel):
    review_id: str
    text: str
    rating: float | None = None


class ReaderRequest(BaseModel):
    question: str = Field(min_length=3, max_length=300)
    reviews: list[ReviewInput] = Field(min_length=1, max_length=5)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global qa_reader
    qa_reader = pipeline(
        "question-answering",
        model=MODEL_ID,
        tokenizer=MODEL_ID,
        device=0 if torch.cuda.is_available() else -1,
    )
    yield
    qa_reader = None


app = FastAPI(title="Cari.in pretrained reader", lifespan=lifespan)


@app.get("/health")
def health():
    return {"status": "ready" if qa_reader is not None else "loading", "model": MODEL_ID}


@app.post("/answer")
def answer(request: ReaderRequest):
    if qa_reader is None:
        raise HTTPException(status_code=503, detail="Reader model is still loading.")

    ranked: list[dict[str, Any]] = []
    for review in request.reviews:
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
