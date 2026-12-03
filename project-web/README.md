# Cari.in — Semantic Search & QA Skincare

Aplikasi web untuk proyek kelompok:

1. **Kecerdasan Komputasional**: _Semantic Search_ katalog skincare (dibandingkan dengan baseline BM25).
2. **NLP**: _Question Answering_ produk berbasis ulasan konsumen (bahasa Inggris).

Web dijalankan di Netlify. PostgreSQL dan FastAPI (retriever + reader NLP) berjalan di VM yang sama.
Next.js mengambil katalog dan ulasan dari endpoint FastAPI yang dilindungi API key, lalu meneruskan
pertanyaan ke endpoint reader. PostgreSQL hanya menerima koneksi lokal dari VM; port 5432 tidak
dibuka ke internet dan kredensial database tidak disimpan di Netlify.

File JSON di `data/` dipakai sebagai sumber impor awal ke PostgreSQL. Saat development, jika URL API
VM belum diatur, web memakai file JSON lokal sebagai fallback.

## Cara menjalankan

Dibangun dengan **Next.js 16 (App Router)** + React 19 + **TypeScript** (`.tsx`). Syarat: Node.js 20.9 atau lebih baru.

```bash
npm install
npm run dev      # mode pengembangan (hot reload)
```

Lalu buka **http://localhost:3000**.

Untuk versi produksi: `npm run build` lalu `npm start`.

## Struktur folder

```
project-web/
├── app/
│   ├── layout.tsx              # layout global: font, header, footer, CSS
│   ├── page.tsx                # /              Beranda + Semantic Search
│   ├── product/[id]/page.tsx   # /product/:id   Detail produk + Tanya Produk (QA)
│   ├── about/page.tsx          # /about         Tentang proyek & tim
│   ├── api/                   # Route Handlers = API dummy (dulu server.js)
│   │   ├── products/route.ts          GET  /api/products
│   │   ├── products/[id]/route.ts     GET  /api/products/:id
│   │   ├── search/route.ts            POST /api/search
│   │   └── ask/route.ts               POST /api/ask
│   └── styles/
│       ├── tokens.css         # design token (warna, font, radius, shadow) — sesuai Figma
│       └── style.css          # komponen & layout
├── components/                # komponen React (.tsx) (SearchPage, ProductPage, ProductCard, Icon, …)
├── lib/
│   ├── api.ts                 # SATU-SATUNYA tempat fetch ke /api/*
│   ├── config.ts              # APP_NAME, CATEGORIES, RETRIEVER_LABELS
│   ├── format.ts              # format Rupiah, skor, highlight
│   ├── types.ts               # tipe data API (Product, SearchResult, AskResponse, …)
│   └── engine.ts              # pencarian katalog (server-only)
└── data/
    ├── products.json          # Katalog skincare (50 produk)
    └── reviews.json           # 849 ulasan pelanggan
database/
├── 001_init.sql               # skema PostgreSQL + sedikit contoh data
└── ERD.md                     # ERD skema database
reader_service/import_json_to_postgres.py # mengimpor data JSON ke PostgreSQL di VM
```

Desain tidak diubah: CSS lama dipakai apa adanya, dan struktur HTML/kelas CSS di komponen React
sama dengan versi HTML sebelumnya.

## Format data

Data yang dipakai dikurasi dari metadata dan ulasan Amazon Reviews 2023 All Beauty. Katalog berisi
50 produk skincare dan 849 ulasan berbahasa Inggris yang teks HTML-nya telah dibersihkan serta
duplikatnya dihapus. File JSON di bawah menjadi sumber impor awal ke PostgreSQL.

### `data/products.json` — array produk

```json
[
  {
    "id": "p01",
    "name": "Nama Produk",
    "brand": "Nama Brand",
    "category": "Cleanser",
    "price": 89000,
    "size": "120 ml",
    "image": null,
    "skin_types": ["Berminyak", "Berjerawat"],
    "tags": ["salicylic acid", "kontrol minyak"],
    "description": "Deskripsi produk. Dipecah per kalimat menjadi chunk untuk pencarian."
  }
]
```

| Field | Wajib | Keterangan |
|---|---|---|
| `id` | ya | Unik; dipakai di URL `/product/<id>` dan sebagai kunci di `reviews.json` |
| `name`, `brand` | ya | Teks |
| `category` | ya | Salah satu: `Cleanser`, `Toner`, `Serum`, `Moisturizer`, `Sunscreen`, `Exfoliator` (kapital di depan) |
| `price` | ya | Angka dalam Rupiah, tanpa titik (mis. `89000`) |
| `description` | ya | Sumber `matched_chunk`; dipecah per kalimat |
| `image` | tidak | URL gambar, atau `null` untuk placeholder warna + ikon |
| `size`, `skin_types`, `tags` | tidak | Ditampilkan di halaman produk; `tags` ikut dipakai pencarian |

Kalau dataset kamu punya kategori lain, tambahkan juga di `CATEGORIES` (`lib/config.ts`),
`CATEGORY_IDS` (`lib/engine.ts`), dan ikonnya di `CATEGORY_ICON` (`components/Icon.tsx`).

### `data/reviews.json` — objek: `id` produk → array ulasan

```json
{
  "p01": [
    { "review_id": "R0101", "rating": 5, "text": "Review text in English. It does not feel greasy at all." }
  ]
}
```

| Field | Wajib | Keterangan |
|---|---|---|
| `review_id` | ya | Unik; tampil di kartu bukti |
| `text` | ya | Teks ulasan (bahasa Inggris); `answer_start`/`answer_end` adalah offset karakter di teks ini |
| `rating` | tidak | 1–5; tampil sebagai ★ di kartu bukti |

Selama data masih kosong, UI tetap berjalan: katalog menampilkan pesan "belum ada produk",
pencarian menampilkan state "tidak ada hasil", dan halaman produk menampilkan "produk tidak ditemukan".

## Mengganti nama aplikasi

Ubah satu konstanta di `lib/config.ts`:

```js
export const APP_NAME = 'Cari.in';
```

Header, `<title>`, footer, dan halaman Tentang otomatis ikut berubah.

## API aplikasi

Setiap respons menyertakan `latency_ms`.

| Method | Endpoint | Body / Query | Respons |
|---|---|---|---|
| GET | `/api/products?category=` | `category` opsional | `{ total, products }` |
| GET | `/api/products/:id` | — | `{ product }` |
| POST | `/api/search` | `{ query, mode: "semantic"\|"bm25", topK, category }` | `{ results: [{ id, name, brand, category, price, image, score, matched_chunk, matched_terms }], total }` |
| POST | `/api/ask` | `{ productId, question, retriever: "bm25"\|"pretrained"\|"domain", k: 1\|3\|5 }` | `{ answerable, answer, confidence, evidence: [{ review_id, text, answer_start, answer_end, score }] }` |

Catatan:
- `matched_terms` (tambahan) dipakai UI untuk highlight kata yang cocok di `matched_chunk`.
- Untuk BM25, `score` adalah skor yang dinormalisasi ke 0–1 untuk tampilan; skor mentah ada di `raw_score`.
- `/api/ask` mengambil ulasan produk dari PostgreSQL, lalu mengirimkannya ke reader FastAPI di VM.
- Kueri `__error__` sengaja memicu error 500 untuk menguji state error di UI.

## PostgreSQL di VM dan impor data

Database berada di VM yang juga menjalankan API. Pastikan repo dan file `data/products.json` serta
`data/reviews.json` tersedia di VM. Jangan membuka port PostgreSQL `5432` pada UFW atau firewall
provider. PostgreSQL cukup listen pada `127.0.0.1`; Netlify berkomunikasi dengan VM melalui HTTPS
dan API key.

### 1. Instal PostgreSQL dan siapkan schema di VM

Jalankan dari SSH VM Ubuntu:

```bash
apt update
apt install -y postgresql
systemctl enable --now postgresql
sudo -u postgres psql
```

Di prompt `psql`, buat database dan role API (read-only) serta role import, lalu atur password
masing-masing secara interaktif:

```sql
CREATE DATABASE cariin;
CREATE ROLE cari_app LOGIN;
\password cari_app
CREATE ROLE cari_import LOGIN;
\password cari_import
\q
```

Pastikan `listen_addresses = '127.0.0.1'` pada konfigurasi PostgreSQL (biasanya
`/etc/postgresql/<versi>/main/postgresql.conf`), lalu reload PostgreSQL. Jalankan migration dan impor
sebagai akun `postgres` lokal:

```bash
cd /root/Cari.In/project-web
sudo -u postgres psql -d cariin -v ON_ERROR_STOP=1 < database/001_init.sql
sudo -u postgres psql -d cariin -c 'GRANT CONNECT ON DATABASE cariin TO cari_app, cari_import; GRANT USAGE ON SCHEMA public TO cari_app, cari_import; GRANT SELECT ON ALL TABLES IN SCHEMA public TO cari_app; GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO cari_import; GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO cari_import; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO cari_app;'
```

The importer inserts or updates products, skin-type labels, tags, and reviews from both JSON files.
Use `cari_import` only for the import; the API uses the read-only `cari_app` role. Set the import
connection string with a password generated by `openssl rand -hex 32` (hex characters are URL-safe),
then run:

```bash
read -rsp 'Import DB password: ' DB_PASSWORD; echo
export IMPORT_DATABASE_URL="postgresql://cari_import:${DB_PASSWORD}@127.0.0.1:5432/cariin"
.venv/bin/python reader_service/import_json_to_postgres.py
unset IMPORT_DATABASE_URL DB_PASSWORD
```

### 2. Simpan konfigurasi rahasia pada VM

Create `/etc/cari-reader.env` with permissions `600`, owned by `root`. It is loaded by the
`cari-reader` systemd service. Set `DATABASE_URL` to a local connection string for `cari_app`, and
set `VM_API_KEY` to a long random secret generated by `openssl rand -hex 32`. Do not paste either
value into chat or commit the file.
Add this line to `/etc/systemd/system/cari-reader.service` under `[Service]`:

```ini
EnvironmentFile=/etc/cari-reader.env
```

Install Python dependencies, reload systemd, and restart the API:

```bash
cd /root/Cari.In/project-web
.venv/bin/pip install -r reader_service/requirements.txt
systemctl daemon-reload
systemctl restart cari-reader
systemctl status cari-reader --no-pager
```

### 3. Hubungkan Netlify

In Netlify Site configuration → Environment variables, set:

- `CATALOG_API_URL` = public HTTPS base URL of the VM API (no `/answer` suffix).
- `READER_API_URL` = same URL plus `/answer`.
- `VM_API_KEY` = same secret as on the VM.

Lalu deploy ulang Netlify. Untuk development lokal, simpan tiga nilai yang sama di `.env.local`.
Jangan tambahkan `DATABASE_URL` ke Netlify: browser dan deployment Next.js tidak tersambung langsung
ke PostgreSQL.

UI tidak perlu diubah.

## Demo yang disarankan saat presentasi

(Setelah dataset diisi.)

- **Semantic vs BM25**: klik *Bandingkan*, lalu coba kueri dengan sinonim, mis. "serum untuk bekas jerawat".
  BM25 hanya menemukan kata yang sama persis, sedangkan mode semantic juga menemukan istilah serupa.
- **QA terjawab**: pilih produk yang ulasannya membahas tekstur, tanya "Does it feel greasy?".
- **QA tidak terjawab**: tanya "Does it leave a white cast?" pada produk non-sunscreen.
- **Pengaruh retriever**: bandingkan retriever BM25 dan Domain-adapted untuk pertanyaan yang memakai sinonim
  (mis. ulasan menulis "sticky", pertanyaan memakai "greasy").
````
