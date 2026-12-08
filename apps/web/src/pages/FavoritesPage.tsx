import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, Heart } from "lucide-react";
import { Link } from "react-router-dom";
import { useFavorites } from "../components/FavoritesProvider";
import { ProductGrid } from "../components/ProductGrid";
import { usePageMeta } from "../hooks/usePageMeta";
import { api } from "../lib/api";
import type { Product } from "../types";

export function FavoritesPage() {
  usePageMeta("Yêu thích / Favorites", "Xem lại các sản phẩm đã lưu tại Konyappi Shop.");
  const favorites = useFavorites();
  const lookup = useQuery({
    queryKey: ["favorite-products", favorites.ids],
    enabled: !favorites.isLoading && !favorites.loadError && favorites.ids.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const products: Product[] = [];
      for (let start = 0; start < favorites.ids.length; start += 50) {
        products.push(...await api.productsByIds(favorites.ids.slice(start, start + 50), signal));
      }
      return products;
    },
  });
  const productsById = new Map(lookup.data?.map((product) => [product.id, product]));
  const products = favorites.ids.flatMap((id) => {
    const product = productsById.get(id);
    return product ? [product] : [];
  });
  const unavailable = lookup.isSuccess && !lookup.isPlaceholderData && products.length < favorites.ids.length;

  return (
    <section className="wrap cart-page favorites-page">
      <div className="breadcrumbs">
        <Link to="/">Trang chủ / Home</Link><span aria-hidden="true">/</span><span>Yêu thích / Favorites</span>
      </div>
      <div className="cart-heading"><h1>Yêu thích / Favorites</h1></div>
      {favorites.isGuest && (
        <p className="favorites-note">
          <Link to="/login?next=%2Ffavorites">Đăng nhập để đồng bộ danh sách / Sign in to sync favorites</Link>
        </p>
      )}

      {favorites.isLoading || (favorites.ids.length > 0 && lookup.isLoading) ? (
        <p className="favorites-status" role="status">Đang tải danh sách / Loading favorites…</p>
      ) : favorites.loadError || (favorites.ids.length > 0 && lookup.isError) ? (
        <div className="favorites-status">
          <p role="alert">Không thể tải danh sách yêu thích. / Couldn't load favorites.</p>
          <button type="button" className="button button-dark" onClick={() => {
            if (favorites.loadError) favorites.retry();
            else void lookup.refetch();
          }}>Thử lại / Try again</button>
        </div>
      ) : favorites.ids.length === 0 ? (
        <div className="cart-empty">
          <span className="empty-icon"><Heart aria-hidden="true" /></span>
          <h2>Chưa có sản phẩm yêu thích / No favorites yet</h2>
          <p>Nhấn trái tim trên sản phẩm để lưu lại. / Tap the heart on a product to save it.</p>
          <Link to="/products" className="button button-dark">Khám phá sản phẩm / Browse products <ArrowRight size={16} /></Link>
        </div>
      ) : (
        <>
          {unavailable && (
            <p className="favorites-note">Một số sản phẩm đã lưu hiện không còn hiển thị. / Some saved products are no longer listed.</p>
          )}
          {products.length > 0 && <ProductGrid products={products} />}
        </>
      )}
    </section>
  );
}
