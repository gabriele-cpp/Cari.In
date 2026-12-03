# ERD Cari.in (rancangan PostgreSQL)

Diagram ini mengikuti tabel PostgreSQL di `001_init.sql`. Produk dan ulasan demo diimpor dari JSON terkurasi; selama berjalan, aplikasi membaca PostgreSQL melalui API pada VM.

```mermaid
erDiagram
    PRODUCTS ||--o{ REVIEWS : has
    PRODUCTS ||--o{ PRODUCT_SKIN_TYPES : supports
    PRODUCTS ||--o{ PRODUCT_TAGS : described_by

    PRODUCTS {
        varchar asin PK
        text name
        text brand
        text category
        integer price_idr
        text size
        text image_url
        text description
        timestamptz created_at
    }

    REVIEWS {
        varchar review_id PK
        varchar product_asin FK
        text review_text
        numeric rating
        timestamptz created_at
    }

    PRODUCT_SKIN_TYPES {
        bigint id PK
        varchar product_asin FK
        text skin_type
    }

    PRODUCT_TAGS {
        bigint id PK
        varchar product_asin FK
        text tag
    }
```

## Cara membaca relasi

- Satu **product** dapat memiliki nol atau banyak **reviews**. Setiap review terhubung ke satu product melalui `product_asin`.
- Satu **product** dapat memiliki nol atau banyak **product_skin_types**. Contohnya, satu produk bisa ditandai cocok untuk kulit oily dan sensitive.
- Satu **product** dapat memiliki nol atau banyak **product_tags** yang menyimpan kata kunci atau fitur produk.
- `asin` menjadi primary key produk dan menjadi foreign key pada tabel-tabel terkait.

## Catatan PostgreSQL

- `price_idr` menyimpan harga dalam Rupiah sebagai bilangan bulat.
- `rating` boleh kosong, atau bernilai dari 1 sampai 5.
- Menghapus produk akan menghapus ulasan, tipe kulit, dan tag terkait (`ON DELETE CASCADE`).
- `product_skin_types` dan `product_tags` memiliki aturan unik agar kombinasi produk dan nilai yang sama tidak tersimpan berulang.
