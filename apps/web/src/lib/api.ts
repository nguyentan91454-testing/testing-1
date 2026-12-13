import type { Cart, CheckoutResult, LightingResult, Product, TaxonomyItem } from "../types";

export interface Customer {
  id: string; email: string; name: string; avatarUrl: string | null; emailVerifiedAt: string | null;
  phone: string | null; province: string | null; ward: string | null; addressDetail: string | null;
}
export interface CustomerAddress {
  id: string;
  label: string | null;
  recipientName: string;
  phone: string;
  province: string;
  district: string;
  ward: string;
  addressDetail: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}
export type CustomerOrder = {
  id: string;
  code: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  totalVnd: number;
  paidVnd: number;
  codAmountVnd: number;
  createdAt: string;
  updatedAt: string;
  items: Array<{ productName: string; variantName: string | null; quantity: number; unitPriceVnd: number }>;
  shipment: { provider: string; trackingCode: string | null; status: string } | null;
  customerName?: string;
  phone?: string;
  province?: string;
  district?: string;
  ward?: string;
  addressDetail?: string;
  shippingFeeGrossVnd?: number;
  shippingFeeCustomerVnd?: number;
  discountVnd?: number;
  subtotalVnd?: number;
  note?: string | null;
  events?: Array<{ type: string; fromStatus: string | null; toStatus: string | null; createdAt: string }>;
};
export type CustomerOrderDetail = Omit<CustomerOrder, "items"> & {
  items: Array<CustomerOrder["items"][number] & { id: string; review: { rating: number } | null }>;
};
export type ProductReview = {
  id: string;
  reviewerName: string;
  rating: number;
  comment: string;
  createdAt: string;
};
export type ProductReviews = {
  reviews: ProductReview[];
  samples: ProductReview[];
  averageRating: number | null;
  total: number;
  totalPages: number;
};
export type ProfileUpdate = Partial<Pick<Customer, "name" | "phone" | "province" | "ward" | "addressDetail">>;
export type FirebaseLoginResult = Customer & { isNewAccount: boolean };
export interface RegistrationResult { verificationRequired: true; emailSent: boolean; email: string }
export interface RecommendationResponse { products: Array<Product & { reason: string; recommendationEventId: string; recommendationScore: number; recommendationSource: "CONTENT" | "COLLABORATIVE" | "HYBRID" }>; algorithm: "CONTENT" | "COLLABORATIVE" | "HYBRID" }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly issues?: Array<{ path: Array<string | number>; code: string; message: string }>) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "include",
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => null) as { data?: T; message?: string; code?: string; issues?: Array<{ path: Array<string | number>; code: string; message: string }> } | null;
  if (!response.ok) throw new ApiError(body?.message ?? "Không thể kết nối máy chủ. Vui lòng thử lại.", response.status, body?.code, body?.issues);
  return (body?.data ?? body) as T;
}

async function requestWithMeta<T>(path: string): Promise<{ data: T; meta?: { page: number; limit: number; total: number; totalPages: number } }> {
  const response = await fetch(`/api/v1${path}`, { credentials: "include" });
  const body = await response.json().catch(() => null) as { data?: T; meta?: { page: number; limit: number; total: number; totalPages: number }; message?: string; code?: string } | null;
  if (!response.ok) throw new ApiError(body?.message ?? "Không thể kết nối máy chủ.", response.status, body?.code);
  return { data: body?.data ?? ([] as T), meta: body?.meta };
}

async function requestMultipart<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("avatar", file);
  const response = await fetch('/api/v1' + path, { method: "POST", credentials: "include", body: form });
  const body = await response.json().catch(() => null) as { data?: T; message?: string; code?: string } | null;
  if (!response.ok) throw new ApiError(body?.message ?? "Không thể tải ảnh lên.", response.status, body?.code);
  return (body?.data ?? body) as T;
}

async function requestAudioTranscription(file: File): Promise<{ text: string }> {
  const form = new FormData();
  form.append("audio", file);
  const response = await fetch("/api/v1/chat/transcribe", { method: "POST", credentials: "include", body: form });
  const body = await response.json().catch(() => null) as { data?: { text: string }; message?: string; code?: string } | null;
  if (!response.ok) throw new ApiError(body?.message ?? "Không thể nhận dạng giọng nói.", response.status, body?.code);
  return body?.data ?? { text: "" };
}

export const api = {
  trendingProducts: () => request<Product[]>("/products/trending"),
  products: (search: URLSearchParams) => request<Product[]>(`/products?${search.toString()}`),
  catalog: (search: URLSearchParams) => requestWithMeta<Product[]>(`/products?${search.toString()}`),
  recommendations: (slug: string, limit = 4, mode: "similar" | "companion" = "similar") => request<RecommendationResponse>(`/recommendations/products/${encodeURIComponent(slug)}?limit=${limit}&mode=${mode}`),
  placementRecommendations: (placement: "home" | "cart") => request<RecommendationResponse>(`/recommendations/${placement}`),
  recommendationInteraction: (productId: string) => request<void>("/recommendations/interactions", { method: "POST", body: JSON.stringify({ productId, type: "VIEW" }), keepalive: true }),
  recommendationAction: (id: string, action: "SHOW" | "CLICK") => request<void>(`/recommendations/events/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ action }), keepalive: true }),
  product: (slug: string) => request<Product>(`/products/${encodeURIComponent(slug)}`),
  productReviews: (slug: string, page: number) => request<ProductReviews>(`/products/${encodeURIComponent(slug)}/reviews?page=${page}`),
  categories: () => request<TaxonomyItem[]>("/categories"),
  productsByIds: (productIds: string[], signal?: AbortSignal) => request<Product[]>("/products/lookup", {
    method: "POST", body: JSON.stringify({ productIds }), signal,
  }),
  spaces: () => request<TaxonomyItem[]>("/spaces"),
  styles: () => request<TaxonomyItem[]>("/styles"),
  cart: () => request<Cart>("/cart"),
  addCartItem: (variantId: string, quantity: number, recommendationEventId?: string) => request<Cart>("/cart/items", { method: "POST", body: JSON.stringify({ variantId, quantity, recommendationEventId }) }),
  updateCartItem: (itemId: string, quantity: number) => request<Cart>(`/cart/items/${itemId}`, { method: "PATCH", body: JSON.stringify({ quantity }) }),
  removeCartItem: (itemId: string) => request<Cart>(`/cart/items/${itemId}`, { method: "DELETE" }),
  clearCart: () => request<Cart>("/cart/items", { method: "DELETE" }),
  lightingRoomTypes: () => request<Array<{ roomType: string; lumenPerM2: number; notes: string | null }>>("/lighting/room-types"),
  calculateLighting: (input: { areaM2: number; roomType: string; ceilingHeightM: number; clearanceHeightM: number }) => request<LightingResult>("/lighting/calculate", { method: "POST", body: JSON.stringify(input) }),
  sendMessage: (message: string) => request<{ messageId: string; answer: string; limitedMode: boolean; latencyMs: number }>("/chat/messages", { method: "POST", body: JSON.stringify({ message }) }),
  sendChatMessage: (input: { message: string; contactDetails?: { name: string; phone: string }; orderVerification?: { code: string; phoneLast4: string } }) => request<{ messageId: string; answer: string; limitedMode: boolean; latencyMs: number; products?: Array<{ id: string; slug: string; name: string; priceVnd: number; image: { url: string; alt: string } | null; variantId: string | null; reason?: string; recommendationEventId?: string }> }>("/chat/messages", { method: "POST", body: JSON.stringify(input) }),
  transcribeChatAudio: requestAudioTranscription,
  createContactRequest: (input:{name:string;phone:string;message:string}) => request<{id:string;status:string}>("/chat/contact-requests", { method:"POST", body:JSON.stringify(input) }),
  resetChat: () => request<{ sessionId: string }>("/chat/session/reset", { method: "POST" }),
  chatFeedback: (messageId: string, feedback: 1 | -1) => request<{ messageId: string; feedback: number }>(`/chat/messages/${messageId}/feedback`, { method: "PATCH", body: JSON.stringify({ feedback }) }),
  applyCoupon: (code: string) => request<Cart>("/cart/coupon", { method: "POST", body: JSON.stringify({ code }) }),
  removeCoupon: () => request<Cart>("/cart/coupon", { method: "DELETE" }),
  customer: () => request<Customer>("/auth/me"),
  favorites: (customerId: string, signal?: AbortSignal) => request<string[]>("/auth/favorites", {
    headers: { "x-favorites-customer": customerId }, signal,
  }),
  saveFavorites: (customerId: string, productIds: string[], signal?: AbortSignal) => request<string[]>("/auth/favorites", {
    method: "POST", headers: { "x-favorites-customer": customerId }, body: JSON.stringify({ productIds }), signal,
  }),
  removeFavorite: (customerId: string, productId: string) => request<void>("/auth/favorites/" + encodeURIComponent(productId), {
    method: "DELETE", headers: { "x-favorites-customer": customerId },
  }),
  addresses: () => request<CustomerAddress[]>("/auth/addresses"),
  customerOrders: (status = "ALL", page = 1) => requestWithMeta<CustomerOrder[]>("/orders/mine?status=" + encodeURIComponent(status) + "&page=" + page + "&limit=10"),
  customerOrder: (id: string) => request<CustomerOrderDetail>("/orders/mine/" + encodeURIComponent(id)),
  submitOrderReview: (orderId: string, itemId: string, input: { rating: number; comment: string }) =>
    request<{ id: string; rating: number }>(`/orders/mine/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/review`, {
      method: "POST", body: JSON.stringify(input),
    }),
  createAddress: (input: Omit<CustomerAddress, "id" | "createdAt" | "updatedAt">) => request<CustomerAddress>("/auth/addresses", { method: "POST", body: JSON.stringify(input) }),
  updateAddress: (id: string, input: Partial<Omit<CustomerAddress, "id" | "createdAt" | "updatedAt">>) => request<CustomerAddress>(`/auth/addresses/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  setDefaultAddress: (id: string) => request<CustomerAddress>(`/auth/addresses/${id}/default`, { method: "POST" }),
  deleteAddress: (id: string) => request<CustomerAddress[]>(`/auth/addresses/${id}`, { method: "DELETE" }),
  customerLogin: (input: { email: string; password: string }) => request<Customer>("/auth/login", { method: "POST", body: JSON.stringify(input) }),
  forgotPassword: (email: string) => request<void>("/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) }),
  resetPassword: (token: string, password: string) => request<void>("/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) }),
  customerRegister: (input: { name: string; email: string; password: string }) => request<RegistrationResult>("/auth/register", { method: "POST", body: JSON.stringify(input) }),
  customerFirebase: (idToken: string) => request<FirebaseLoginResult>("/auth/firebase", { method: "POST", headers: { authorization: `Bearer ${idToken}` }, body: JSON.stringify({}) }),
  updateProfile: (input: ProfileUpdate) => request<Customer>("/auth/profile", { method: "PATCH", body: JSON.stringify(input) }),
  uploadAvatar: (file: File) => requestMultipart<Customer>("/auth/profile/avatar", file),
  removeAvatar: () => request<Customer>("/auth/profile/avatar", { method: "DELETE" }),
  resendVerification: (email: string) => request<void>("/auth/resend-verification", { method: "POST", body: JSON.stringify({ email }) }),
  authProviders: () => request<{ providers: Array<{ type: "credentials" | "google"; linked: boolean; email?: string }> }>("/auth/providers"),
  unlinkGoogle: () => request<void>("/auth/providers/google", { method: "DELETE" }),
  setPassword: (password: string) => request<void>("/auth/set-password", { method: "POST", body: JSON.stringify({ password }) }),
  changePassword: (currentPassword: string, newPassword: string) => request<void>("/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),
  customerLogout: () => request<void>("/auth/logout", { method: "POST" }),
  trackOrder: (code: string, token: string) => request<any>(`/orders/track/${encodeURIComponent(code)}`, { headers: { "x-order-tracking-token": token } }),
  trackOrderByPhone: (orderCode: string, phone: string) => request<any>("/orders/track-verify", { method: "POST", body: JSON.stringify({ orderCode, phone }) }),
  trackOrderQr: (code: string, token: string) => request<any>(`/orders/track/${encodeURIComponent(code)}/qr`, { headers: { "x-order-tracking-token": token } }),
  confirmTrackedPayment: (code: string, token: string) => request<any>(`/orders/track/${encodeURIComponent(code)}/confirm-payment`, { method: "POST", headers: { "x-order-tracking-token": token } }),
  confirmTrackedPaymentByPhone: (orderCode: string, phone: string) => request<any>("/orders/track-verify/confirm-payment", { method: "POST", body: JSON.stringify({ orderCode, phone }) }),
  checkout: (input: { customerName: string; phone: string; email: string; province: string; district: string; ward: string; addressDetail: string; paymentMethod: "COD" | "VIETQR"; note?: string }, idempotencyKey: string) => request<CheckoutResult>("/orders", { method: "POST", headers: { "idempotency-key": idempotencyKey }, body: JSON.stringify(input) }),
  confirmMockPayment: (orderCode: string, trackingToken: string) => request<{ code: string; paidVnd: number; paymentStatus: string; orderStatus: string; alreadyProcessed: boolean }>(`/orders/track/${encodeURIComponent(orderCode)}/confirm-payment`, { method: "POST", headers: { "x-order-tracking-token": trackingToken } }),
};
