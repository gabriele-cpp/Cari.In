/**
 * lib/engine.ts
 * Search and response utilities used by the server-side Route Handlers.
 * Catalog records are supplied by the PostgreSQL repository.
 */
import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { BackendApiError } from './backend-api';
import type { Product, ProductBody, ProductsBody, SearchBody, SearchMode, SearchResult } from './types';

/* =========================================================
 * Utilitas umum
 * ========================================================= */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Delay acak 150–400 ms supaya loading state di UI terlihat
const randomDelay = () => 150 + Math.floor(Math.random() * 251);
const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// "Acak" tapi konsisten untuk input yang sama (hash FNV-1a -> 0..1)
function seededRandom(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Normalisasi teks: huruf kecil, buang tanda baca, rapikan spasi
function normalize(text: unknown): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Stopword sederhana (Indonesia + sedikit Inggris) untuk pencarian
const SEARCH_STOPWORDS = new Set([
  'yang', 'untuk', 'dan', 'di', 'ke', 'dari', 'dengan', 'ini', 'itu', 'atau', 'juga',
  'saya', 'aku', 'buat', 'bagi', 'pada', 'agar', 'supaya', 'bisa', 'ada', 'lebih',
  'sangat', 'yg', 'utk', 'tidak', 'tanpa', 'cocok', 'produk', 'the', 'a', 'an', 'for',
  'and', 'of', 'to', 'with', 'my', 'is', 'dalam', 'jadi', 'tapi', 'karena', 'akan',
]);

function tokenize(text: unknown, stopwords: Set<string> = SEARCH_STOPWORDS): string[] {
  return normalize(text)
    .split(' ')
    .filter((t) => t.length > 1 && !stopwords.has(t));
}

interface Sentence {
  text: string;
  start: number;
  end: number;
}

// Pecah teks jadi kalimat beserta offset karakter aslinya.
// Titik dianggap akhir kalimat hanya jika diikuti spasi/akhir teks (supaya "0.5%" aman).
function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const isEnd = /[.!?]/.test(ch) && (i === text.length - 1 || /\s/.test(text[i + 1]));
    if (isEnd || i === text.length - 1) {
      const raw = text.slice(start, i + 1);
      const lead = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (trimmed) out.push({ text: trimmed, start: start + lead, end: start + lead + trimmed.length });
      start = i + 1;
    }
  }
  return out;
}

type RouteParams = Record<string, string | string[] | undefined>;
type Handler<T> = (request: NextRequest, params: RouteParams) => T | Promise<T>;

/**
 * Pembungkus Route Handler: delay acak + latency_ms + penanganan error seragam.
 * handler menerima (request, params) dan mengembalikan objek JSON.
 */
export function endpoint<T extends object>(handler: Handler<T>) {
  return async (request: NextRequest, context: { params: Promise<RouteParams> }) => {
    const t0 = Date.now();
    try {
      await sleep(randomDelay());
      const params = context?.params ? await context.params : {};
      const body = await handler(request, params);
      return NextResponse.json({ ...body, latency_ms: Date.now() - t0 });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : err instanceof BackendApiError ? 503 : 500;
      if (status === 500) console.error(err);
      const message = err instanceof Error && err.message ? err.message : 'Terjadi kesalahan pada server.';
      return NextResponse.json({ error: message, latency_ms: Date.now() - t0 }, { status });
    }
  };
}

/** Baca body JSON; body kosong / tidak valid dianggap objek kosong. */
export async function readJson(request: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
}

/* =========================================================
 * Data produk
 * ========================================================= */

const CATEGORY_IDS = new Set(['cleanser', 'toner', 'serum', 'moisturizer', 'sunscreen', 'exfoliator']);

function parseCategory(category: unknown): string {
  const c = String(category || '').trim().toLowerCase();
  if (!c || c === 'semua' || c === 'all') return '';
  if (!CATEGORY_IDS.has(c)) throw new HttpError(400, `Kategori "${category}" tidak dikenal.`);
  return c;
}

/* =========================================================
 * Simulasi "semantic" search: kamus konsep/sinonim.
 * Kueri & produk dipetakan ke konsep; skor = cakupan konsep kueri.
 * (Nanti diganti custom embedding + cosine similarity.)
 * ========================================================= */

const CONCEPTS: Record<string, string[]> = {
  cleanser: ['sabun cuci muka', 'sabun muka', 'cuci muka', 'pembersih wajah', 'pembersih', 'facial wash', 'face wash', 'cleanser', 'foam', 'busa', 'sabun'],
  toner: ['toner', 'penyegar'],
  serum: ['serum', 'essence', 'ampoule'],
  moisturizer: ['pelembap', 'pelembab', 'moisturizer', 'moisturiser', 'krim', 'cream'],
  sunscreen: ['sunscreen', 'tabir surya', 'sunblock', 'spf', 'sun'],
  exfoliator: ['eksfoliasi', 'eksfoliator', 'exfoliator', 'exfoliant', 'peeling', 'scrub', 'pengelupasan', 'aha', 'bha'],
  oily: ['berminyak', 'minyak', 'oily', 'sebum', 'kilap', 'mengkilap'],
  dry: ['kulit kering', 'kering', 'dry', 'bersisik', 'dehidrasi'],
  sensitive: ['sensitif', 'sensitive', 'kemerahan', 'iritasi', 'menenangkan', 'calming', 'soothing', 'redness'],
  acne: ['berjerawat', 'jerawat', 'acne', 'breakout', 'blemish', 'beruntusan'],
  acne_scar: ['bekas jerawat', 'noda hitam', 'flek', 'hiperpigmentasi', 'pigmentasi', 'dark spot', 'noda'],
  bright: ['mencerahkan', 'cerah', 'glow', 'glowing', 'kusam', 'brightening'],
  light: ['tidak lengket', 'lengket', 'ringan', 'lightweight', 'cepat meresap', 'tidak berat', 'airy', 'gel'],
  hot: ['cuaca panas', 'panas', 'tropis', 'gerah', 'humid'],
  hydra: ['hidrasi', 'melembapkan', 'hydrating', 'terhidrasi', 'hyaluronic', 'lembap'],
  pores: ['pori pori', 'pori', 'pores', 'komedo', 'blackhead'],
  whitecast: ['whitecast', 'white cast', 'abu abu', 'keputihan'],
  aging: ['garis halus', 'kerutan', 'anti aging', 'penuaan', 'retinol', 'retinal', 'elastis'],
  barrier: ['skin barrier', 'barrier', 'ceramide', 'lapisan pelindung'],
  gentle: ['tanpa pewangi', 'fragrance free', 'lembut', 'gentle'],
};

// Deteksi konsep + token yang sudah "tertutup" frasa konsep
function detectConcepts(normText: string) {
  const padded = ` ${normText} `;
  const concepts = new Set<string>();
  const covered = new Set<string>();
  for (const [id, phrases] of Object.entries(CONCEPTS)) {
    for (const ph of phrases) {
      if (padded.includes(` ${ph} `)) {
        concepts.add(id);
        ph.split(' ').forEach((t) => covered.add(t));
      }
    }
  }
  return { concepts, covered };
}

interface IndexedDoc {
  product: Product;
  id: string;
  category: string;
  padded: string;
  concepts: Set<string>;
  tf: Record<string, number>;
  len: number;
  chunks: string[];
}

interface Scored {
  doc: IndexedDoc;
  score: number;
  raw?: number;
  terms: string[];
}

function buildProductIndex(products: Product[]): IndexedDoc[] {
  return products.map((p) => {
    const fullText = [p.name, p.brand, p.category, p.description, (p.tags || []).join('. ')].join('. ');
    const norm = normalize(fullText);
    const { concepts } = detectConcepts(norm);
    const category = String(p.category || '').toLowerCase();
    concepts.add(category);
    const tokens = tokenize(fullText);
    const tf: Record<string, number> = {};
    tokens.forEach((t) => { tf[t] = (tf[t] || 0) + 1; });
    return {
      product: p,
      id: p.id,
      category,
      padded: ` ${norm} `,
      concepts,
      tf,
      len: tokens.length,
      chunks: splitSentences(p.description || '').map((s) => s.text),
    };
  });
}

function corpusStats(index: IndexedDoc[]) {
  const nDocs = index.length;
  const avgDl = nDocs ? index.reduce((sum, doc) => sum + doc.len, 0) / nDocs || 1 : 1;
  const df: Record<string, number> = {};
  index.forEach((doc) => Object.keys(doc.tf).forEach((token) => { df[token] = (df[token] || 0) + 1; }));
  return { nDocs, avgDl, df };
}

function semanticSearch(query: string, candidates: IndexedDoc[]): Scored[] {
  const qNorm = normalize(query);
  const { concepts: qConcepts, covered } = detectConcepts(qNorm);
  const leftover = [...new Set(tokenize(query).filter((t) => !covered.has(t)))];
  const qCats = [...qConcepts].filter((c) => CATEGORY_IDS.has(c));
  const out: Scored[] = [];

  for (const doc of candidates) {
    let total = 0;
    let hit = 0;
    const terms: string[] = [];

    for (const c of qConcepts) {
      const w = CATEGORY_IDS.has(c) ? 2 : 1; // konsep kategori lebih berbobot
      total += w;
      if (doc.concepts.has(c)) {
        hit += w;
        CONCEPTS[c].forEach((ph) => { if (doc.padded.includes(` ${ph} `)) terms.push(ph); });
      }
    }
    for (const t of leftover) {
      total += 0.5;
      if (doc.tf[t]) { hit += 0.5; terms.push(t); }
    }
    if (!total || !hit) continue;

    let coverage = hit / total;
    if (qCats.length && !qCats.includes(doc.category)) coverage *= 0.5; // beda kategori -> turun
    const noise = seededRandom(`${qNorm}|${doc.id}`);
    const score = clamp(0.28 + 0.64 * coverage + noise * 0.06, 0, 0.98);
    if (score >= 0.34) out.push({ doc, score, terms });
  }
  return out;
}

function bm25Search(
  query: string,
  candidates: IndexedDoc[],
  stats: ReturnType<typeof corpusStats>,
): Scored[] {
  const qTokens = [...new Set(tokenize(query))];
  const k1 = 1.5;
  const b = 0.75;
  const out: Scored[] = [];

  for (const doc of candidates) {
    let raw = 0;
    const terms: string[] = [];
    for (const t of qTokens) {
      const tf = doc.tf[t];
      if (!tf) continue;
      const df = stats.df[t] || 0;
      const idf = Math.log(1 + (stats.nDocs - df + 0.5) / (df + 0.5));
      raw += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.len) / stats.avgDl)));
      terms.push(t);
    }
    if (raw <= 0) continue;
    // Skor BM25 tidak terbatas; dinormalisasi ke 0..1 hanya untuk tampilan progress bar
    out.push({ doc, score: 1 - Math.exp(-raw / 5), raw, terms });
  }
  return out;
}

// Pilih potongan teks (chunk) yang paling banyak memuat kata yang cocok
function bestChunk(doc: IndexedDoc, terms: string[]): string {
  let best = doc.chunks[0] || '';
  let bestCount = -1;
  for (const chunk of doc.chunks) {
    const padded = ` ${normalize(chunk)} `;
    const count = terms.filter((t) => padded.includes(` ${t} `)).length;
    if (count > bestCount) { best = chunk; bestCount = count; }
  }
  return best;
}

/* =========================================================
 * Operasi API (dipanggil oleh app/api/*)
 * ========================================================= */

/** GET /api/products?category= */
export function listProducts(category: string | null, products: Product[]): ProductsBody {
  const cat = parseCategory(category);
  const list = products.filter((p) => !cat || p.category.toLowerCase() === cat);
  return { total: list.length, products: list };
}

/** GET /api/products/:id */
export function getProduct(id: unknown, products: Product[]): ProductBody {
  const p = products.find((x) => x.id === id);
  if (!p) throw new HttpError(404, 'Produk tidak ditemukan.');
  return { product: p };
}

/** POST /api/search  { query, mode, topK, category } */
export function search(body: Record<string, unknown> = {}, products: Product[] = []): SearchBody {
  const { query = '', mode = 'semantic', topK = 10, category = '' } = body;
  const q = String(query).trim();

  if (!q) throw new HttpError(400, 'Kueri tidak boleh kosong.');
  if (q.length > 300) throw new HttpError(400, 'Kueri terlalu panjang (maks. 300 karakter).');
  if (q.toLowerCase() === '__error__') throw new HttpError(500, 'Simulasi error server (kueri "__error__").');
  if (mode !== 'semantic' && mode !== 'bm25') throw new HttpError(400, 'Mode harus "semantic" atau "bm25".');

  const k = [5, 10, 20].includes(Number(topK)) ? Number(topK) : 10;
  const cat = parseCategory(category);
  const productIndex = buildProductIndex(products);
  const stats = corpusStats(productIndex);
  const candidates = productIndex.filter((d) => !cat || d.category === cat);

  const scored = mode === 'semantic'
    ? semanticSearch(q, candidates)
    : bm25Search(q, candidates, stats);
  scored.sort((a, b) => b.score - a.score);

  const results: SearchResult[] = scored.slice(0, k).map(({ doc, score, raw, terms }) => {
    const p = doc.product;
    const uniqueTerms = [...new Set(terms)];
    return {
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      price: p.price,
      image: p.image,
      score: round(score),
      ...(raw != null ? { raw_score: round(raw) } : {}),
      matched_chunk: bestChunk(doc, uniqueTerms),
      matched_terms: uniqueTerms, // tambahan: dipakai UI untuk highlight
    };
  });

  return { query: q, mode: mode as SearchMode, topK: k, category: cat || 'semua', total: scored.length, results };
}
