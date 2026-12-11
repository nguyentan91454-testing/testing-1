import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PackageSearch } from "lucide-react";
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { api } from "../lib/api";
import type { Product } from "../types";
import { ProductCard } from "./ProductCard";

export function ProductSkeleton({ count = 8 }: { count?: number }) {
  return (
    <>
      <span className="sr-only" role="status">Đang tải sản phẩm…</span>
      <div className="product-grid" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => <div className="product-skeleton" key={index}><span /><i /><i /></div>)}
      </div>
    </>
  );
}

export function ProductFeedState({ title, description, action, onRetry }: {
  title: string;
  description?: string;
  action?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="product-feed-state">
      <PackageSearch size={27} aria-hidden="true" />
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {onRetry && <button type="button" className="button shop-primary" onClick={onRetry}>Tải lại</button>}
      {action}
    </div>
  );
}

export function ProductGrid({ products }: { products: Product[] }) {
  const queryClient = useQueryClient();
  const addMutation = useMutation({
    mutationFn: ({ variantId, eventId }: { variantId: string; eventId: string | undefined }) => api.addCartItem(variantId, 1, eventId),
    onSuccess: (cart) => queryClient.setQueryData(["cart"], cart),
  });
  if (products.length === 0) return <ProductFeedState title="Chưa tìm thấy sản phẩm phù hợp" />;

  return (
    <>
      <div className="product-grid">
        {products.map((product) => <ProductCard
          key={product.id}
          product={product}
          addPending={addMutation.isPending}
          adding={addMutation.isPending && addMutation.variables?.variantId === product.variants[0]?.id}
          onAdd={(variantId) => addMutation.mutate({ variantId, eventId: product.recommendationEventId })}
        />)}
      </div>
      {(addMutation.isSuccess || addMutation.isError) && (
        <div className="shop-cart-feedback">
          {addMutation.isError ? <span role="alert">{addMutation.error.message}</span> : (
            <><span role="status">Đã thêm vào giỏ hàng.</span><Link to="/cart">Xem giỏ</Link></>
          )}
          <button type="button" onClick={() => addMutation.reset()} aria-label="Đóng thông báo">×</button>
        </div>
      )}
    </>
  );
}
