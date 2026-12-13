import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowRight, ArrowUpRight } from "lucide-react";
import { api } from "../lib/api";
import { useRecommendationIdentity } from "../hooks/useRecommendationIdentity";
import { ProductFeedState, ProductGrid, ProductSkeleton } from "../components/ProductGrid";
import { LightingCalculator } from "../components/LightingCalculator";
import { usePageMeta } from "../hooks/usePageMeta";

function publicImage(fileName: string) {
  const baseUrl = import.meta.env.R2_PUBLIC_BASE_URL;
  return baseUrl ? `${baseUrl}/scenes/${fileName}` : `/images/scenes/${fileName}`;
}

const roomScenes = [
  { slug: "phong-khach", name: "Phòng khách", image: "photo-1600210492486-724fe5c67fb0.jpg" },
  { slug: "ban-an", name: "Bàn ăn", image: "photo-1600607687939-ce8a6c25118c.jpg" },
  { slug: "phong-ngu", name: "Phòng ngủ", image: "photo-1616486338812-3dadae4b4ace.jpg" },
];
const styleScenes = [
  { slug: "bac-au", name: "Bắc Âu", image: "photo-1600210492493-0946911123ea.jpg" },
  { slug: "hien-dai", name: "Hiện đại", image: "photo-1600607687920-4e2a09cf159d.jpg" },
  { slug: "indochine", name: "Indochine", image: "photo-1616486029423-aaa4789e8c9a.jpg" },
];

export function HomePage() {
  const { identity, isReady } = useRecommendationIdentity();
  usePageMeta("Đồ gia dụng, đèn và trang trí", "Mua sắm thiết bị gia dụng, đèn và đồ trang trí theo từng phòng tại Konyappi Shop.");
  const products = useQuery({
    queryKey: ["products", "trending"],
    queryFn: api.trendingProducts,
  });
  const spaces = useQuery({ queryKey: ["spaces"], queryFn: api.spaces });
  const recommendations = useQuery({ queryKey: ["recommendations", "home", identity], enabled: isReady, queryFn: () => api.placementRecommendations("home"), retry: false, staleTime: 0 });
  const moreSpaces = spaces.data?.filter((space) => !roomScenes.some((room) => room.slug === space.slug));
  const trendingIds = new Set(products.data?.map(({ id }) => id));
  const suggestions = recommendations.data?.products.filter(({ id }) => !trendingIds.has(id)) ?? [];

  return (
    <div className="shop-home">
      <section className="wrap shop-intro" aria-labelledby="shop-intro-title">
        <div className="shop-intro-copy">
          <h1 id="shop-intro-title">Đồ gia dụng, đèn và trang trí</h1>
          <p>Từ chiếc đèn đầu giường đến những món đồ dùng hằng ngày trong bếp.</p>
          <div className="shop-intro-actions">
            <Link to="/products" className="button shop-primary">Xem sản phẩm <ArrowRight size={17} /></Link>
            <Link to="/#spaces" className="shop-text-action">Chọn theo phòng <ArrowDown size={16} /></Link>
          </div>
        </div>
        <div className="shop-intro-media">
          <img className="shop-intro-image" src={publicImage("photo-1556911220-e15b29be8c8f.jpg")} alt="Người nấu ăn trong căn bếp với nồi và dụng cụ nhà bếp" fetchPriority="high" />
        </div>
      </section>

      <section className="wrap shop-section" aria-labelledby="shop-trending">
        <div className="shop-section-heading">
          <h2 id="shop-trending">Đang được quan tâm</h2>
          <Link to="/products" className="shop-text-action">Xem tất cả <ArrowRight size={16} /></Link>
        </div>
        <div aria-busy={products.isPending || undefined}>
          {products.isPending ? <ProductSkeleton /> : products.isError ? (
            <ProductFeedState title="Chưa tải được sản phẩm" onRetry={() => void products.refetch()} />
          ) : products.data.length ? (
            <ProductGrid products={products.data} />
          ) : (
            <ProductFeedState title="Chưa đủ dữ liệu để xếp hạng" action={<Link className="button shop-primary" to="/products">Xem danh mục</Link>} />
          )}
        </div>
      </section>

      {!!suggestions.length && <section className="wrap shop-section"><div className="shop-section-heading"><h2>Gợi ý cho bạn</h2></div><ProductGrid products={suggestions} /></section>}
      <section className="wrap shop-section" id="spaces" aria-labelledby="shop-rooms">
        <div className="shop-section-heading"><h2 id="shop-rooms">Đèn và đồ dùng theo phòng</h2></div>
        <SceneGrid scenes={roomScenes} filter="space" />
        {!!moreSpaces?.length && <div className="shop-scene-links">{moreSpaces.map((space) => (
          <Link className="shop-text-action" key={space.id} to={`/products?space=${space.slug}`}>{space.name}<ArrowRight size={16} /></Link>
        ))}</div>}
      </section>

      <section className="wrap shop-section" aria-labelledby="shop-styles">
        <div className="shop-section-heading"><h2 id="shop-styles">Bộ sưu tập theo phong cách</h2></div>
        <SceneGrid scenes={styleScenes} filter="style" />
      </section>

      <section className="lighting-band" id="lighting"><div className="wrap"><LightingCalculator /></div></section>
    </div>
  );
}

function SceneGrid({ scenes, filter }: { scenes: typeof roomScenes; filter: "space" | "style" }) {
  return <div className="shop-scene-grid">{scenes.map((scene) => (
    <Link key={scene.slug} className="shop-scene" to={`/products?${filter}=${scene.slug}`}>
      <img src={publicImage(scene.image)} alt="" loading="lazy" />
      <span>{scene.name}<ArrowUpRight size={17} aria-hidden="true" /></span>
    </Link>
  ))}</div>;
}
