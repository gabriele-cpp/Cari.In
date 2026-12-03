import { endpoint, HttpError } from '@/lib/engine';
import { getProductById } from '@/lib/catalog';

export const dynamic = 'force-dynamic';

// GET /api/products/:id
export const GET = endpoint(async (_request, params) => {
  const product = await getProductById(params.id);
  if (!product) throw new HttpError(404, 'Produk tidak ditemukan.');
  return { product };
});
