import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Star } from "lucide-react";
import { ApiError, api, type CustomerOrderDetail } from "../lib/api";

type OrderItem = CustomerOrderDetail["items"][number];

export function OrderItemReview({ orderId, item }: { orderId: string; item: OrderItem }) {
  const [isOpen, setIsOpen] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const queryClient = useQueryClient();
  const orderKey = ["customer-order", orderId];
  const submit = useMutation({
    mutationFn: () => api.submitOrderReview(orderId, item.id, { rating, comment }),
    onSuccess: (review) => {
      queryClient.setQueryData<CustomerOrderDetail>(orderKey, (current) => current && ({
        ...current,
        items: current.items.map((orderItem) => orderItem.id === item.id ? { ...orderItem, review } : orderItem),
      }));
      void queryClient.invalidateQueries({ queryKey: ["product-reviews"] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: orderKey });
      }
    },
  });

  if (item.review) return <div className="order-item-review-status" role="status">
    <Check size={15} aria-hidden="true"/> Đã đánh giá / Reviewed · {item.review.rating}/5
  </div>;

  if (!isOpen) return <button className="order-item-review-open text-link" type="button" onClick={() => setIsOpen(true)}>
    <Star size={15} aria-hidden="true"/> Viết đánh giá / Write a review
  </button>;

  return <form className="order-item-review-form" aria-label={`Đánh giá ${item.productName}`} onSubmit={(event) => {
    event.preventDefault();
    if (rating && comment.trim() && !submit.isPending) submit.mutate();
  }}>
    <fieldset disabled={submit.isPending}>
      <legend>Chọn số sao / Rate this product</legend>
      <div className="order-item-review-stars">
        {[1, 2, 3, 4, 5].map((star) => <label key={star}>
          <input type="radio" name={`rating-${item.id}`} value={star} checked={rating === star}
            onChange={() => setRating(star)} aria-label={`${star} sao`} required/>
          <span><Star size={22} fill={star <= rating ? "currentColor" : "none"} aria-hidden="true"/></span>
        </label>)}
      </div>
      <label className="order-item-review-comment">
        Nhận xét / Your review
        <textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={1000} rows={3} required/>
      </label>
      <div className="order-item-review-actions">
        <button className="button button-dark" type="submit" disabled={!rating || !comment.trim()}>
          {submit.isPending ? "Đang gửi / Sending" : "Gửi đánh giá / Submit review"}
        </button>
        <button className="text-link" type="button" onClick={() => setIsOpen(false)}>Hủy / Cancel</button>
      </div>
    </fieldset>
    {submit.isError && <p className="inline-error" role="alert">{submit.error.message}</p>}
  </form>;
}
