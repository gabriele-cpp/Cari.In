import { endpoint, readJson, HttpError } from '@/lib/engine';
import { getProductById, getProductReviews } from '@/lib/catalog';

export const dynamic = 'force-dynamic';

// POST /api/ask  { productId, question, retriever: "bm25"|"pretrained"|"domain", k: 1|3|5 }
export const POST = endpoint(async (request) => {
  const body = await readJson(request);
  const productId = String(body.productId || '');
  const question = String(body.question || '').trim();
  const product = await getProductById(productId);
  if (!product) throw new HttpError(404, 'Produk tidak ditemukan.');
  if (question.length < 3) throw new HttpError(400, 'Pertanyaan terlalu pendek.');
  if (question.length > 300) throw new HttpError(400, 'Pertanyaan terlalu panjang (maks. 300 karakter).');

  const reviews = await getProductReviews(product.id);
  if (!reviews.length) throw new HttpError(422, 'Belum ada ulasan untuk produk ini.');
  const readerUrl = process.env.READER_API_URL?.trim();
  if (!readerUrl) throw new HttpError(503, 'The VM reader API is not configured.');

  let response: Response;
  try {
    response = await fetch(readerUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': process.env.VM_API_KEY || '',
      },
      body: JSON.stringify({ question, reviews }),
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
    evidence: Array<{
      review_id: string;
      text: string;
      rating?: number;
      answer_start: number | null;
      answer_end: number | null;
      score: number;
    }>;
  };

  return {
    product_id: product.id,
    question,
    retriever: 'pretrained',
    k: 5,
    answerable: result.answerable,
    answer: result.answer,
    confidence: result.confidence,
    message: result.answerable ? null : 'No supporting answer was found in the available reviews.',
    evidence: result.evidence,
  };
});
