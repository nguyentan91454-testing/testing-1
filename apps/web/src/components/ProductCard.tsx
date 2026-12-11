import { useState } from "react";
import { Link } from "react-router-dom";
import { Heart, ImageOff, LoaderCircle, ShoppingBag } from "lucide-react";
import { useFavorites } from "./FavoritesProvider";
import { categoryLabel } from "../lib/catalog-labels";
import { formatVnd } from "../lib/format";
import { api } from "../lib/api";
import { useRecommendationImpression } from "../hooks/useRecommendationImpression";
import type { Product } from "../types";

export function ProductCard({ product, onAdd, addPending, adding }: {
  product: Product;
  onAdd: (variantId: string) => void;
  addPending?: boolean;
  adding?: boolean;
}) {
  const favorites = useFavorites();
  const impression = useRecommendationImpression(product.recommendationEventId);
  const trackClick = () => {
    if (product.recommendationEventId) void api.recommendationAction(product.recommendationEventId, "CLICK").catch(() => {});
  };
  const isFavorite = favorites.ids.includes(product.id);
  const [failedImage, setFailedImage] = useState<string>();
  const variant = product.variants[0];
  const image = product.images[0];
  const category = product.categories?.[0]?.category;
  const price = variant?.priceVnd ?? product.minPriceVnd;
  const wasPrice = variant?.compareAtPriceVnd ?? 0;
  const discount = wasPrice > price ? Math.round((1 - price / wasPrice) * 100) : 0;
  const productUrl = `/products/${product.slug}`;

  return (
    <article className="product-card" ref={impression}>
      <div className="product-media">
        <Link className="product-image" to={productUrl} state={{ recommendationEventId: product.recommendationEventId }} tabIndex={-1} aria-label={`Xem ${product.name}`} onClick={trackClick}>
          {image && failedImage !== image.url ? (
            <img src={image.url} alt={image.alt ?? product.name} loading="lazy" onError={() => setFailedImage(image.url)} />
          ) : (
            <div className="product-no-image"><ImageOff size={25} aria-hidden="true" /><span>Chưa có ảnh</span></div>
          )}
          {discount > 0 && <span className="product-sale-tag">−{discount}%</span>}
        </Link>
        <button
          type="button"
          className="product-favorite"
          aria-pressed={isFavorite}
          aria-label={`Yêu thích ${product.name}`}
          title={isFavorite ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
          disabled={favorites.isLoading || favorites.loadError || favorites.isUpdating}
          onClick={() => favorites.toggle(product.id)}
        >
          <Heart size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="product-info">
        {category && <span className="shop-product-category">{categoryLabel(category)}</span>}
        <Link to={productUrl} state={{ recommendationEventId: product.recommendationEventId }} className="product-name" onClick={trackClick}>{product.name}</Link>
        {product.reason && <small>{product.reason}</small>}
        <div className="product-card-bottom">
          <div><strong>{formatVnd(price)}</strong>{wasPrice > price && <del>{formatVnd(wasPrice)}</del>}</div>
          <button
            type="button"
            className="quick-add"
            disabled={addPending || !variant || variant.stockQty < 1}
            onClick={() => variant && onAdd(variant.id)}
            aria-label={`Thêm ${product.name} vào giỏ`}
            aria-busy={adding || undefined}
            title="Thêm vào giỏ"
          >
            {adding ? <LoaderCircle size={18} className="shop-spinner" aria-hidden="true" /> : <ShoppingBag size={18} aria-hidden="true" />}
          </button>
        </div>
        {variant && variant.stockQty <= 3 && <span className={`stock-note ${variant.stockQty < 1 ? "out" : ""}`}>{variant.stockQty < 1 ? "Tạm hết hàng" : `Còn ${variant.stockQty} sản phẩm`}</span>}
      </div>
    </article>
  );
}
