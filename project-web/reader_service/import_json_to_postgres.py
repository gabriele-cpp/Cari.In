"""Import the web's curated JSON catalog and reviews into PostgreSQL on the VM."""

import json
import os
from pathlib import Path

import psycopg


def main() -> None:
    database_url = os.environ.get("IMPORT_DATABASE_URL", "").strip()
    if not database_url:
        raise SystemExit("Set IMPORT_DATABASE_URL in the VM environment before importing.")

    project_root = Path(__file__).resolve().parents[1]
    products = json.loads((project_root / "data" / "products.json").read_text(encoding="utf-8"))
    reviews_by_product = json.loads(
        (project_root / "data" / "reviews.json").read_text(encoding="utf-8")
    )
    product_ids = [product["id"] for product in products]

    with psycopg.connect(database_url) as connection:
        for product in products:
            connection.execute(
                """
                INSERT INTO products (asin, name, brand, category, price_idr, size, image_url, description)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (asin) DO UPDATE SET
                    name = EXCLUDED.name,
                    brand = EXCLUDED.brand,
                    category = EXCLUDED.category,
                    price_idr = EXCLUDED.price_idr,
                    size = EXCLUDED.size,
                    image_url = EXCLUDED.image_url,
                    description = EXCLUDED.description
                """,
                (
                    product["id"], product["name"], product["brand"], product["category"],
                    product["price"], product.get("size"), product.get("image"),
                    product.get("description") or "",
                ),
            )

        connection.execute(
            "DELETE FROM product_skin_types WHERE product_asin = ANY(%s::varchar[])",
            (product_ids,),
        )
        connection.execute(
            "DELETE FROM product_tags WHERE product_asin = ANY(%s::varchar[])",
            (product_ids,),
        )

        skin_types_count = 0
        tags_count = 0
        review_count = 0
        for product in products:
            asin = product["id"]
            for raw_skin_types in product.get("skin_types") or []:
                for skin_type in (item.strip() for item in str(raw_skin_types).split(",")):
                    if skin_type:
                        connection.execute(
                            "INSERT INTO product_skin_types (product_asin, skin_type) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                            (asin, skin_type),
                        )
                        skin_types_count += 1
            for tag in product.get("tags") or []:
                if tag:
                    connection.execute(
                        "INSERT INTO product_tags (product_asin, tag) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                        (asin, tag),
                    )
                    tags_count += 1
            for review in reviews_by_product.get(asin, []):
                connection.execute(
                    """
                    INSERT INTO reviews (review_id, product_asin, review_text, rating)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (review_id) DO UPDATE SET
                        product_asin = EXCLUDED.product_asin,
                        review_text = EXCLUDED.review_text,
                        rating = EXCLUDED.rating
                    """,
                    (review["review_id"], asin, review["text"], review.get("rating")),
                )
                review_count += 1

    print(
        f"Imported {len(products)} products, {review_count} reviews, "
        f"{skin_types_count} skin-type labels, and {tags_count} tags."
    )


if __name__ == "__main__":
    main()
