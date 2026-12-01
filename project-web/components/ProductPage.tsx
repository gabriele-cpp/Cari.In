'use client';

/**
 * components/ProductPage.js
 * Halaman Detail Produk + Tanya Produk (QA berbasis ulasan):
 * memuat produk, mengirim pertanyaan, menampilkan jawaban + bukti,
 * state no-answer, dan riwayat pertanyaan sesi ini.
 */
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { APP_NAME } from '@/lib/config';
import { formatRupiah, spanSegments } from '@/lib/format';
import type { AskParams, AskResponse, Evidence, Product, Retriever } from '@/lib/types';
import Highlight from './Highlight';
import Icon from './Icon';
import ProductThumb, { CategoryTag } from './ProductThumb';
import StateBlock from './StateBlock';

const EXAMPLE_QUESTIONS = [
  'Does it feel greasy?',
  'Is it good for sensitive skin?',
  'How does it smell?',
  'Does it leave a white cast?',
];

const MAX_LEN = 300;

// Common Indonesian words used to hint that questions should be in English.
const ID_HINT_WORDS = ['apakah', 'apa', 'tidak', 'kulit', 'bagaimana', 'untuk', 'yang', 'bikin', 'lengket', 'berminyak', 'cocok', 'bau', 'wangi'];

type QaResult =
  | { kind: 'loading' }
  | { kind: 'answer'; data: AskResponse; params: Required<AskParams> }
  | { kind: 'error'; message: string };

interface HistoryItem {
  question: string;
  answerable: boolean;
  answer: string | null;
  time: Date;
}

const timeFmt = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' });

function EvidenceCard({ ev, index, answerable }: { ev: Evidence; index: number; answerable: boolean }) {
  const isPrimary = answerable && index === 0;
  return (
    <li className={`evidence-card${isPrimary ? ' is-primary' : ''}`}>
      <div className="evidence-card__head">
        {isPrimary
          ? <span className="badge badge--evidence">Most relevant</span>
          : <span className="badge badge--muted">#{index + 1}</span>}
        {ev.rating ? <span className="stars" aria-label={`Rating ${ev.rating} out of 5`}>★ {ev.rating}/5</span> : null}
      </div>
      <p className="evidence-card__text" lang="en">
        {answerable
          ? <Highlight segments={spanSegments(ev.text, ev.answer_start, ev.answer_end)} className="answer-span" />
          : ev.text}
      </p>
    </li>
  );
}

function ProductInfo({ product: p }: { product: Product }) {
  return (
    <>
      <ProductThumb product={p} size="lg" />
      <div className="product-info__body">
        <div><CategoryTag category={p.category} /></div>
        <h1 className="product-info__name">{p.name}</h1>
        <p className="product-info__brand">{p.brand}</p>
        <p className="product-info__price">{formatRupiah(p.price)}</p>
        <p className="product-info__desc">{p.description}</p>
        <table className="spec-table">
          <caption className="visually-hidden">Product specifications</caption>
          <tbody>
            <tr><th scope="row">Brand</th><td>{p.brand || '—'}</td></tr>
            <tr><th scope="row">Size</th><td>{p.size || '—'}</td></tr>
            <tr><th scope="row">Skin types</th><td>{(p.skin_types || []).join(', ') || '—'}</td></tr>
            <tr><th scope="row">Customer reviews</th><td>{p.review_count ?? 0}</td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function ProductPage({ productId }: { productId: string }) {
  const [product, setProduct] = useState<Product | null>(null);
  const [productError, setProductError] = useState('');
  const [question, setQuestion] = useState('');
  const retriever: Retriever = 'domain';
  const k = 3;
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<QaResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]); // disimpan di memori saja (hilang saat halaman ditutup)

  const seqRef = useRef(0);
  const inputEl = useRef<HTMLTextAreaElement>(null);

  /* ---------- Produk ---------- */
  useEffect(() => {
    if (!productId) {
      setProductError('Product ID is missing. Open a product from the search page.');
      return;
    }
    let cancelled = false;
    api.getProduct(productId)
      .then(({ product: p }) => {
        if (cancelled) return;
        setProduct(p);
        document.title = `${p.name} · ${APP_NAME}`;
      })
      .catch(() => { if (!cancelled) setProductError('Please return to search and try another product.'); });
    return () => { cancelled = true; };
  }, [productId]);

  const trimmed = question.trim();
  const canSubmit = Boolean(product) && !loading && trimmed.length >= 3;
  const words = question.toLowerCase().split(/[^a-z]+/);
  const looksIndonesian = words.some((w) => ID_HINT_WORDS.includes(w));

  /* ---------- QA ---------- */
  async function ask(text = question) {
    const q = text.trim();
    if (!product || q.length < 3) {
      inputEl.current?.focus();
      return;
    }

    const seq = ++seqRef.current;
    setLoading(true);
    setResult({ kind: 'loading' });

    const params: Required<AskParams> = { productId: product.id, question: q, retriever, k };

    try {
      const data = await api.ask(params);
      if (seq !== seqRef.current) return;
      setResult({ kind: 'answer', data, params });
      setHistory((h) => [
        { question: q, answerable: data.answerable, answer: data.answer, time: new Date() },
        ...h,
      ].slice(0, 20));
    } catch (err) {
      if (seq !== seqRef.current) return;
      setResult({ kind: 'error', message: 'Please try again in a moment.' });
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }

  const askExample = (q: string) => {
    setQuestion(q);
    ask(q);
  };

  // Tombol pensil di riwayat -> isi ulang pertanyaan untuk diedit
  const editHistory = (item: HistoryItem) => {
    setQuestion(item.question);
    requestAnimationFrame(() => {
      const el = inputEl.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  /* ---------- Render jawaban ---------- */
  let resultBody = null;
  if (result && result.kind === 'loading') {
    resultBody = (
      <>
        <div className="answer-card" aria-hidden="true">
          <span className="skeleton skeleton--line skeleton--w40" />
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--line skeleton--w60" />
        </div>
        <h3 className="evidence-title"><Icon name="quote" size={16} /><span>Finding relevant reviews…</span></h3>
        <div className="evidence-list">
          {Array.from({ length: Math.min(k, 3) }, (_, i) => (
            <div className="evidence-card" aria-hidden="true" key={i}>
              <span className="skeleton skeleton--line skeleton--w40" />
              <span className="skeleton skeleton--block" />
              <span className="skeleton skeleton--bar" />
            </div>
          ))}
        </div>
      </>
    );
  } else if (result && result.kind === 'error') {
    resultBody = (
      <div className="qa-error" role="alert">
        <Icon name="alert" size={18} />
        <div>
            <p>We couldn’t find an answer. {result.message}</p>
          <button type="button" className="btn btn--inverted btn--sm" style={{ marginTop: 8 }} onClick={() => ask()}>
            <Icon name="refresh" size={14} /><span>Try again</span>
          </button>
        </div>
      </div>
    );
  } else if (result && result.kind === 'answer') {
    const { data, params } = result;
    const evidence = data.evidence || [];
    const meta = (
      <div className="answer-card__meta">
        {!data.answerable && <span className="badge badge--low">No answer found</span>}
      </div>
    );

    if (data.answerable) {
      const top = evidence[0];
      resultBody = (
        <>
          <article className="answer-card" aria-label="Answer">
            <div className="answer-card__head">
              <span className="eyebrow answer-card__label">Answer</span>
              {meta}
            </div>
            <p className="answer-card__text" lang="en">“{data.answer}”</p>
            {top && <p className="answer-card__foot">Based on customer reviews</p>}
          </article>
          <h3 className="evidence-title"><Icon name="quote" size={16} /><span>Customer reviews ({evidence.length})</span></h3>
          <ol className="evidence-list">
            {evidence.map((ev, i) => <EvidenceCard key={ev.review_id} ev={ev} index={i} answerable />)}
          </ol>
        </>
      );
    } else {
      // State no-answer: kartu netral + ulasan paling mendekati (redup)
      resultBody = (
        <>
          <article className="answer-card answer-card--empty" aria-label="No answer found">
            <div className="answer-card__head">
              <span className="eyebrow">Result</span>
              {meta}
            </div>
            <div className="no-answer">
              <span className="no-answer__icon"><Icon name="info" size={22} /></span>
              <div>
                <p className="no-answer__title">We couldn’t find this information in the available reviews.</p>
                <p className="no-answer__text">Try rephrasing your question or asking about another product detail.</p>
              </div>
            </div>
          </article>
          {evidence.length > 0 && (
            <>
              <h3 className="evidence-title"><Icon name="quote" size={16} /><span>Closest customer reviews</span></h3>
              <ol className="evidence-list is-dim">
                {evidence.map((ev, i) => <EvidenceCard key={ev.review_id} ev={ev} index={i} answerable={false} />)}
              </ol>
            </>
          )}
        </>
      );
    }
  }

  return (
    <main id="main" className="container">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Home</Link>
        {product && (
          <>
            <span className="breadcrumb__sep" aria-hidden="true">/</span>
            <Link href={`/?cat=${encodeURIComponent(product.category)}`}>{product.category}</Link>
            <span className="breadcrumb__sep" aria-hidden="true">/</span>
            <span aria-current="page">{product.name}</span>
          </>
        )}
      </nav>

      <div className="product-layout">
        {/* ===== Kolom kiri: info produk ===== */}
        <article className="product-info" aria-busy={!product && !productError} aria-live="polite">
          {product ? (
            <ProductInfo product={product} />
          ) : productError ? (
            <StateBlock tone="danger" compact title="Product unavailable" text={productError} />
          ) : (
            <>
              <span className="skeleton skeleton--thumb skeleton--thumb-lg" />
              <div className="product-info__body">
                <span className="skeleton skeleton--line skeleton--w40" />
                <span className="skeleton skeleton--title" />
                <span className="skeleton skeleton--line skeleton--w60" />
                <span className="skeleton skeleton--block" />
              </div>
            </>
          )}
        </article>

        {/* ===== Kolom kanan: Tanya produk (QA) ===== */}
        <section className="card qa-panel" aria-labelledby="qa-title">
          <div>
            <p className="eyebrow">Ask the reviews</p>
            <h2 className="qa-title" id="qa-title">Questions about this product</h2>
            <p className="qa-note">
              <Icon name="info" size={16} />
              <span>Ask in English. Answers are based on customer reviews and are not medical advice.</span>
            </p>
          </div>

          <form className="qa-form" noValidate onSubmit={(e) => { e.preventDefault(); ask(); }}>
            <label htmlFor="qa-input" className="visually-hidden">Ask a question about this product</label>
            <textarea
              ref={inputEl}
              id="qa-input"
              className="textarea"
              maxLength={MAX_LEN}
              rows={3}
              placeholder="e.g. Does this moisturizer feel greasy?"
              aria-describedby="qa-help qa-count lang-hint"
              value={question}
              disabled={Boolean(productError)}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                // Enter = kirim, Shift+Enter = baris baru
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  ask();
                }
              }}
            />
            <p id="qa-help" className="visually-hidden">Press Enter to ask. Press Shift+Enter for a new line.</p>

            <div className="qa-form__foot">
              <div>
                <span className="char-count" id="qa-count">{question.length}/{MAX_LEN}</span>
                <p className="lang-hint" id="lang-hint" hidden={!looksIndonesian}>
                  <Icon name="alert" size={14} />
                  <span>Please ask in English. The available customer reviews are in English.</span>
                </p>
              </div>
              <button type="submit" className="btn btn--primary" disabled={!canSubmit}>
                {loading
                  ? <><Icon name="clock" size={18} /><span>Finding an answer…</span></>
                  : <><Icon name="send" size={18} /><span>Ask</span></>}
              </button>
            </div>

            <div className="chip-row" aria-label="Contoh pertanyaan">
              {EXAMPLE_QUESTIONS.map((q) => (
                <button type="button" className="chip chip--example" key={q} disabled={Boolean(productError)} onClick={() => askExample(q)}>
                  {q}
                </button>
              ))}
            </div>

          </form>

          {/* Area jawaban + bukti */}
          <div aria-live="polite" aria-busy={loading}>{resultBody}</div>

          <hr className="divider" />

          {/* Riwayat pertanyaan (sesi ini saja) */}
          <section aria-labelledby="history-title">
            <div className="history-head">
              <h3 className="history-title" id="history-title"><Icon name="history" size={18} /><span>Recent questions</span></h3>
              <button
                type="button"
                className="link-btn link-btn--danger"
                aria-label="Clear question history"
                disabled={history.length === 0}
                onClick={() => setHistory([])}
              >
                Clear all
              </button>
            </div>
            <div>
              {history.length === 0 ? (
                <p className="history-empty">No questions yet.</p>
              ) : (
                <ul className="history-list">
                  {history.map((h) => (
                    <li className="history-item" key={h.time.getTime() + h.question}>
                      <div className="history-item__body">
                        <p className="history-q" lang="en">{h.question}</p>
                        <p className={`history-a ${h.answerable ? 'history-a--ok' : ''}`}>
                          {h.answerable ? `“${h.answer}”` : 'No answer found'}
                          {` · ${timeFmt.format(h.time)}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="icon-btn-square"
                        aria-label={`Edit question: ${h.question}`}
                        title="Edit question"
                        onClick={() => editHistory(h)}
                      >
                        <Icon name="pencil" size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </section>
      </div>
    </main>
  );
}
