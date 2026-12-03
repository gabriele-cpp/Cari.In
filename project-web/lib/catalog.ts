import 'server-only';
import productsJson from '@/data/products.json';
import reviewsJson from '@/data/reviews.json';
import { BackendApiError } from './backend-api';
import type { Product, Review } from './types';

type CatalogResponse = { total: number; products: Product[] };
type ProductResponse = { product: Product };
type ReviewsResponse = { reviews: Review[] };

const fallbackProducts = productsJson as unknown as Product[];
const fallbackReviews = reviewsJson as unknown as Record<string, Review[]>;

function backendBaseUrl(): string | null {
  const baseUrl = process.env.CATALOG_API_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) {
    if (process.env.NODE_ENV === 'production') {
      throw new BackendApiError('CATALOG_API_URL is not configured.');
    }
    return null;
  }
  return baseUrl;
}

async function requestCatalog<T>(path: string): Promise<T> {
  const baseUrl = backendBaseUrl();
  if (!baseUrl) throw new BackendApiError('The VM API URL is not configured.');

  const apiKey = process.env.VM_API_KEY?.trim();
  if (!apiKey) throw new BackendApiError('VM_API_KEY is not configured.');

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      headers: { 'X-API-Key': apiKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    throw new BackendApiError('The VM catalog API is unavailable.', { cause: error });
  }

  if (!response.ok) {
    throw new BackendApiError(`The VM catalog API returned status ${response.status}.`);
  }
  return response.json() as Promise<T>;
}

export async function getAllProducts(): Promise<Product[]> {
  if (!backendBaseUrl()) {
    return fallbackProducts.map((product) => ({
      ...product,
      review_count: fallbackReviews[product.id]?.length || 0,
    }));
  }

  const result = await requestCatalog<CatalogResponse>('/catalog/products');
  return result.products;
}

export async function getProductById(id: unknown): Promise<Product | null> {
  const key = String(id || '');
  if (!backendBaseUrl()) {
    const product = fallbackProducts.find((item) => item.id === key);
    return product
      ? { ...product, review_count: fallbackReviews[product.id]?.length || 0 }
      : null;
  }

  const baseUrl = process.env.CATALOG_API_URL!.trim().replace(/\/+$/, '');
  const apiKey = process.env.VM_API_KEY?.trim();
  if (!apiKey) throw new BackendApiError('VM_API_KEY is not configured.');
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/catalog/products/${encodeURIComponent(key)}`, {
      headers: { 'X-API-Key': apiKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    throw new BackendApiError('The VM catalog API is unavailable.', { cause: error });
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new BackendApiError(`The VM catalog API returned status ${response.status}.`);
  const result = await response.json() as ProductResponse;
  return result.product;
}

export async function getProductReviews(id: string): Promise<Review[]> {
  if (!backendBaseUrl()) return fallbackReviews[id] || [];

  const result = await requestCatalog<ReviewsResponse>(
    `/catalog/products/${encodeURIComponent(id)}/reviews`,
  );
  return result.reviews;
}
