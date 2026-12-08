CREATE TABLE "order_item_reviews" (
    "id" UUID NOT NULL,
    "order_item_id" UUID,
    "product_id" UUID NOT NULL,
    "reviewer_name" TEXT NOT NULL,
    "rating" INTEGER NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
    "comment" TEXT NOT NULL CHECK (char_length(btrim("comment")) BETWEEN 1 AND 1000),
    "is_sample" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_item_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_item_reviews_purchase_required" CHECK ("is_sample" OR "order_item_id" IS NOT NULL),
    CONSTRAINT "order_item_reviews_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "order_item_reviews_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "order_item_reviews_order_item_id_key" ON "order_item_reviews"("order_item_id");
CREATE INDEX "order_item_reviews_product_id_is_sample_created_at_id_idx" ON "order_item_reviews"("product_id", "is_sample", "created_at", "id");
