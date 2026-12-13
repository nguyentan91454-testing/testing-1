import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, PackageCheck, Ruler, ShieldCheck } from "lucide-react";
import { Link, useLocation, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useRecommendationIdentity } from "../hooks/useRecommendationIdentity";
import { formatVnd } from "../lib/format";
import { usePageMeta } from "../hooks/usePageMeta";
import { ProductGrid } from "../components/ProductGrid";
import { ProductReviewSection } from "../components/ProductReviewSection";

export function ProductPage() {
  const { identity, isReady } = useRecommendationIdentity();
  const { slug = "" } = useParams();
  const { state } = useLocation();
  const recommendationEventId = typeof state?.recommendationEventId === "string" ? state.recommendationEventId : undefined;
  usePageMeta(queryTitle(slug), "Thông tin thiết kế, phiên bản và thông số của sản phẩm Konyappi Shop.");
  const [variantIndex, setVariantIndex] = useState(0);
  const [imageIndex,setImageIndex]=useState(0);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["product", slug], queryFn: () => api.product(slug) });
  const view = useQuery({ queryKey: ["recommendation-view", slug, identity], enabled: !!query.data && isReady, queryFn: async () => { await api.recommendationInteraction(query.data!.id); return true; }, retry: false, refetchOnWindowFocus: false, staleTime: 0 });
  const recommendations = useQuery({ queryKey: ["recommendations", slug, "similar", identity], enabled: isReady && (view.isSuccess || view.isError), queryFn: () => api.recommendations(slug, 4, "similar"), staleTime: 0 });
  const companions = useQuery({ queryKey: ["recommendations", slug, "companion", identity], enabled: isReady && (view.isSuccess || view.isError), queryFn: () => api.recommendations(slug, 4, "companion"), staleTime: 0 });
  useEffect(() => {
    if (view.isSuccess) void queryClient.invalidateQueries({ queryKey: ["recommendations", "home", identity] });
  }, [identity, queryClient, view.isSuccess]);
  useEffect(()=>{setVariantIndex(0);setImageIndex(0);},[slug]);
  useEffect(() => {
    if (!query.data || typeof state?.variantId !== "string") return;
    const index = query.data.variants.findIndex((item) => item.id === state.variantId);
    if (index >= 0) setVariantIndex(index);
  }, [query.data, state?.variantId]);
  const add = useMutation({ mutationFn: (variantId: string) => api.addCartItem(variantId, 1, recommendationEventId), onSuccess: (cart) => queryClient.setQueryData(["cart"], cart) });
  if (query.isLoading) return <div className="wrap page-pending"><div className="product-skeleton detail-skeleton"/><span>Đang tải thông tin sản phẩm...</span></div>;
  if (query.isError || !query.data) return <div className="wrap error-page"><span className="eyebrow">KHÔNG TÌM THẤY SẢN PHẨM</span><h1>Sản phẩm này chưa sẵn sàng.</h1><p>{query.error?.message ?? "Sản phẩm có thể đã được cập nhật hoặc tạm ẩn."}</p><Link to="/products" className="button button-dark">Quay lại bộ sưu tập <ArrowRight size={16}/></Link></div>;

  const product = query.data;
  const catalogSpecs = product.attributes?.find(({ attribute }) => attribute.key === "catalog_specs")?.value;
  const specifications = catalogSpecs && typeof catalogSpecs === "object" && !Array.isArray(catalogSpecs) ? Object.entries(catalogSpecs) : [];
  const variant = product.variants[variantIndex] ?? product.variants[0];
  const image = product.images[imageIndex]??product.images[0];
  const discountPercent=variant?.compareAtPriceVnd&&variant.compareAtPriceVnd>variant.priceVnd?Math.round((1-variant.priceVnd/variant.compareAtPriceVnd)*100):0;
  const optionNames = variant?.options?.map(({ value }) => `${value.optionType.name}: ${value.label}`).join(" · ");
  return <div className="wrap product-page">
    <div className="breadcrumbs"><Link to="/">Trang chủ</Link><span>/</span><Link to="/products">Đồ gia dụng & trang trí</Link><span>/</span><span>{product.name}</span></div>
    <div className="product-detail-layout"><div><div className="detail-image">{image ? <img src={image.url} alt={image.alt ?? product.name}/> : <div className="image-missing large"><span>Ảnh minh họa<br/>đang được cập nhật</span></div>}{discountPercent>0&&<span className="detail-sale-tag">-{discountPercent}%</span>}</div>{product.images.length>1&&<div className="detail-thumbnails" aria-label="Thư viện ảnh">{product.images.map((item,index)=><button type="button" key={item.id} className={index===imageIndex?"selected":""} onClick={()=>setImageIndex(index)} aria-label={`Xem ảnh ${index+1}`}><img src={item.url} alt={item.alt??`${product.name}, ảnh ${index+1}`}/></button>)}</div>}</div>
      <section className="product-detail-info"><span className="eyebrow">{product.brand?.name ?? product.categories?.[0]?.category.name ?? "Konyappi Shop"}</span><h1>{product.name}</h1><div className="detail-price">{formatVnd(variant?.priceVnd ?? product.minPriceVnd)}{discountPercent>0&&<><del>{formatVnd(variant!.compareAtPriceVnd!)}</del><span className="detail-sale-copy">Tiết kiệm {discountPercent}%</span></>}</div><p className="detail-description">{product.description ?? "Một thiết kế ánh sáng được lựa chọn cho nhịp sống và không gian của bạn."}</p>
        {product.variants.length > 1 && <div className="variant-picker"><span>Chọn phiên bản</span><div>{product.variants.map((item, index) => <button type="button" className={index === variantIndex ? "selected" : ""} aria-pressed={index === variantIndex} key={item.id} onClick={() => setVariantIndex(index)}>{item.options?.map(({ value }) => value.label).join(" · ") || item.sku}</button>)}</div></div>}
        {optionNames && <p className="selected-option"><Check size={15}/>{optionNames}</p>}
        <div className="stock-status"><span className={variant?.stockQty ? "stock-dot" : "stock-dot empty"}/>{variant?.stockQty ? `Còn ${variant.stockQty} sản phẩm trong kho` : "Phiên bản này tạm hết hàng"}</div>
        <button className="button button-dark add-detail" disabled={!variant || variant.stockQty < 1 || add.isPending} onClick={() => variant && add.mutate(variant.id)}>{add.isPending ? "Đang thêm..." : add.isSuccess ? "Đã thêm vào giỏ" : "Thêm vào giỏ"}<ArrowRight size={17}/></button>
        {add.isError && <p className="inline-error">{add.error.message}</p>}
        <div className="detail-assurances"><div><PackageCheck/><span><strong>Phí giao hàng</strong><small>Hiển thị khi đặt hàng</small></span></div>{!!product.warrantyMonths && <div><ShieldCheck/><span><strong>Bảo hành {product.warrantyMonths} tháng</strong><small>Theo sản phẩm</small></span></div>}<div><Ruler/><span><strong>Thông số sản phẩm</strong><small>Xem chi tiết bên dưới</small></span></div></div>
        <Link to="/products" className="back-link"><ArrowLeft size={15}/> Tiếp tục xem sản phẩm</Link>
      </section>
    </div>
    <section className="spec-section"><div><span className="eyebrow">THÔNG TIN SẢN PHẨM</span><h2>Chi tiết làm nên khác biệt.</h2></div><dl>{product.attributes?.filter(({ attribute }) => !["catalog_specs", "companion_tags", "room_type"].includes(attribute.key) && (!specifications.length || ["catalog_model", "color_palette"].includes(attribute.key))).map((item) => <div key={item.attribute.key}><dt>{item.attribute.label}</dt><dd>{String(item.value)}{item.attribute.unit ? ` ${item.attribute.unit}` : ""}</dd></div>)}{specifications.map(([label, value]) => <div key={label}><dt>{specificationLabels[label] ?? label}</dt><dd>{String(value)}</dd></div>)}{product.categories?.length ? <div><dt>Danh mục</dt><dd>{product.categories.map((item) => item.category.name).join(", ")}</dd></div> : null}{product.spaces?.length ? <div><dt>Không gian phù hợp</dt><dd>{product.spaces.map((item) => item.space.name).join(", ")}</dd></div> : null}</dl></section>
    <ProductReviewSection key={slug} slug={slug}/>
    {(recommendations.data?.products.length ?? 0) > 0 && <section className="related-products"><div className="section-heading"><h2>Sản phẩm tương tự</h2></div><ProductGrid products={recommendations.data?.products ?? []}/></section>}
    {(companions.data?.products.length ?? 0) > 0 && <section className="related-products"><div className="section-heading"><h2>Có thể phối cùng</h2></div><ProductGrid products={companions.data?.products ?? []}/></section>}
  </div>;
}

const specificationLabels: Record<string, string> = {
  Width: "Chiều rộng", Height: "Chiều cao", Depth: "Chiều sâu", Length: "Chiều dài", Diameter: "Đường kính",
  Weight: "Khối lượng", Material: "Chất liệu", Volume: "Dung tích", Power: "Công suất", "Max.": "Công suất bóng tối đa",
  "Total height": "Chiều cao tổng thể", "Base diameter": "Đường kính đế", "Shade diameter": "Đường kính chao",
  "Shade width": "Chiều rộng chao", "Base height": "Chiều cao đế", "Cord length": "Chiều dài dây", "Max. power/bulb": "Công suất tối đa mỗi bóng",
};

function queryTitle(slug: string) { return slug ? slug.replaceAll("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) : "Sản phẩm"; }
