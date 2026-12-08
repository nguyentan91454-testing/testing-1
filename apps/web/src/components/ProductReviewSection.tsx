import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Check, Star } from "lucide-react";
import { api, type ProductReview } from "../lib/api";

const dateFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" });
const ratingFormat = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function ReviewList({ reviews, sample = false }: { reviews: ProductReview[]; sample?: boolean }) {
  return <ul className="product-review-list">
    {reviews.map((review) => <li key={review.id}>
      <div className="product-review-byline">
        <strong>{review.reviewerName}</strong>
        <span className="product-review-label">{!sample && <Check size={14}/>}
          {sample ? "Đánh giá mẫu / Sample review" : "Đã mua hàng / Verified purchase"}
        </span>
        <time dateTime={review.createdAt}>{dateFormat.format(new Date(review.createdAt))}</time>
      </div>
      <span className="product-review-stars" role="img" aria-label={`${review.rating} trên 5 sao`}>
        {[1, 2, 3, 4, 5].map((star) => <Star key={star} size={16} fill={star <= review.rating ? "currentColor" : "none"} aria-hidden="true"/>)}
      </span>
      <p>{review.comment}</p>
    </li>)}
  </ul>;
}

export function ProductReviewSection({ slug }: { slug: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["product-reviews", slug, page],
    queryFn: () => api.productReviews(slug, page),
    placeholderData: keepPreviousData,
  });

  return <section className="product-reviews" aria-labelledby="product-reviews-heading">
    <h2 id="product-reviews-heading">Đánh giá sản phẩm / Product reviews</h2>
    {query.isPending && <p role="status">Đang tải đánh giá…</p>}
    {query.isError && <p role="alert">Không thể tải đánh giá. <button type="button" className="text-link" onClick={() => void query.refetch()}>Thử lại</button></p>}
    {query.data && <>
      {query.data.averageRating === null ? <p>Chưa có đánh giá từ người đã mua.</p> : <>
        <div className="product-review-summary">
          <Star size={20} fill="currentColor" aria-hidden="true"/>
          <strong>{ratingFormat.format(query.data.averageRating)} / 5</strong>
          <span>{query.data.total} đánh giá từ người đã mua</span>
        </div>
        <ReviewList reviews={query.data.reviews}/>
        {query.data.totalPages > 1 && <nav className="customer-order-pagination" aria-label="Phân trang đánh giá">
          <button type="button" disabled={page <= 1 || query.isPlaceholderData} onClick={() => setPage(page - 1)}>Trước</button>
          <span>Trang {page} / {query.data.totalPages}</span>
          <button type="button" disabled={page >= query.data.totalPages || query.isPlaceholderData} onClick={() => setPage(page + 1)}>Sau</button>
        </nav>}
      </>}
      {query.data.samples.length > 0 && <ReviewList reviews={query.data.samples} sample/>}
    </>}
  </section>;
}
