import { endpoint, readJson, ask, getProductReviews, HttpError } from '@/lib/engine';

export const dynamic = 'force-dynamic';

// POST /api/ask  { productId, question, retriever: "bm25"|"pretrained"|"domain", k: 1|3|5 }
export const POST = endpoint(async (request) => {
  const body = await readJson(request);
  const draft = ask({ ...body, retriever: 'pretrained', k: 5 });
  const reviews = getProductReviews(draft.product_id);
  const readerUrl = process.env.READER_API_URL || 'http://127.0.0.1:8001/answer';

  let response: Response;
  try {
    response = await fetch(readerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: draft.question, reviews }),
      cache: 'no-store',
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new HttpError(503, 'The pretrained reader is unavailable. Start the reader service and try again.');
  }

  if (!response.ok) {
    throw new HttpError(503, 'The pretrained reader could not process this question.');
  }

  const result = await response.json() as {
    answerable: boolean;
    answer: string | null;
    confidence: number;
    evidence: typeof draft.evidence;
  };

  return {
    ...draft,
    answerable: result.answerable,
    answer: result.answer,
    confidence: result.confidence,
    message: result.answerable ? null : 'No supporting answer was found in the available reviews.',
    evidence: result.evidence,
  };
});
