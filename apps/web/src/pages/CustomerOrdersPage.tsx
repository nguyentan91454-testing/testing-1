import { ArrowLeft, ChevronLeft, ChevronRight, LoaderCircle, PackageCheck, Truck, X } from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api, type CustomerOrder } from "../lib/api";
import { formatVnd } from "../lib/format";
import { usePageMeta } from "../hooks/usePageMeta";
import { AccountSettingsSidebar } from "../components/AccountSettingsSidebar";
import { OrderItemReview } from "../components/OrderItemReview";

const labels: Record<string, string> = { ALL: "Tất cả", PENDING: "Chờ xác nhận", CONFIRMED: "Đã xác nhận", PACKING: "Đang chuẩn bị", SHIPPED: "Đang giao", DELIVERED: "Đã giao", CANCELLED: "Đã hủy", RETURNED: "Hoàn hàng", COMPLAINT: "Khiếu nại" };
const tabs = ["ALL", "PROCESSING", "SHIPPED", "DELIVERED", "CLOSED"];
const labelsByFilter: Record<string, string> = { ALL: "Tất cả", PROCESSING: "Chờ xử lý", SHIPPED: "Đang giao", DELIVERED: "Đã giao", CLOSED: "Đã hủy / hoàn" };

function statusClass(status: string) { return "customer-order-status status-" + status.toLowerCase(); }

export function CustomerOrdersPage() {
  usePageMeta("Đơn mua", "Xem lại đơn hàng và trạng thái giao hàng của bạn.");
  const [params, setParams] = useSearchParams();
  const status = params.get("status") && tabs.includes(params.get("status")!) ? params.get("status")! : "ALL";
  const selectedId = params.get("order");
  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);
  const customer = useQuery({ queryKey: ["customer"], queryFn: api.customer, retry: false });
  const orders = useQuery({ queryKey: ["customer-orders", status, page], queryFn: () => api.customerOrders(status, page), enabled: Boolean(customer.data) });
  const selected = useQuery({ queryKey: ["customer-order", selectedId], queryFn: () => api.customerOrder(selectedId!), enabled: Boolean(selectedId && customer.data) });
  useEffect(() => {
    if (!selectedId) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") closeOrder(); };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [selectedId, status]);

  if (customer.isPending) return <main className="wrap account-loading"><LoaderCircle className="spin" size={20}/>Đang tải đơn mua</main>;
  if (customer.error instanceof ApiError && customer.error.status === 401) return <Navigate to="/login?next=%2Faccount%2Forders" replace/>;
  if (customer.isError || !customer.data) return <main className="wrap account-page"><div className="customer-auth-alert">Không thể tải tài khoản.</div></main>;

  function selectStatus(next: string) { setParams(next === "ALL" ? {} : { status: next }); }
  function setPage(next: number) { setParams({ ...(status === "ALL" ? {} : { status }), page: String(next) }); }
  function openOrder(order: CustomerOrder) { setParams({ ...(status === "ALL" ? {} : { status }), ...(page > 1 ? { page: String(page) } : {}), order: order.id }); }
  function closeOrder() { setParams({ ...(status === "ALL" ? {} : { status }), ...(page > 1 ? { page: String(page) } : {}) }); }

  return <main className="wrap account-page customer-orders-page">
    <div className="address-settings-layout">
      <AccountSettingsSidebar customer={customer.data} active="orders" />
      <section className="address-settings-content customer-orders-content">
        <div className="breadcrumbs"><Link to="/">Trang chủ</Link><span>/</span><span>Đơn mua</span></div>
        <header className="account-heading"><h1>Đơn mua</h1><p>Theo dõi trạng thái và xem chi tiết các đơn hàng của bạn.</p></header>
        <nav className="customer-order-tabs" aria-label="Lọc trạng thái đơn hàng">{tabs.map((tab) => <button type="button" key={tab} className={status === tab ? "is-active" : ""} onClick={() => selectStatus(tab)}>{labelsByFilter[tab]}</button>)}</nav>
        {orders.isPending ? <div className="account-loading"><LoaderCircle className="spin" size={20}/>Đang tải đơn hàng</div> : orders.isError ? <div className="customer-auth-alert" role="alert">{orders.error.message}</div> : orders.data.data.length === 0 ? <div className="customer-orders-empty"><PackageCheck size={35}/><strong>Chưa có đơn hàng ở trạng thái này</strong><Link to="/products" className="button button-dark">Khám phá sản phẩm</Link></div> : <div className="customer-order-list">{orders.data.data.map((order) => <button type="button" className="customer-order-card" key={order.id} onClick={() => openOrder(order)}><div className="customer-order-card-head"><span>Đơn {order.code}</span><strong className={statusClass(order.orderStatus)}>{labels[order.orderStatus] ?? order.orderStatus}</strong></div><div className="customer-order-items">{order.items.slice(0, 2).map((item, index) => <div key={item.productName + index}><span>{item.productName}<small>Số lượng {item.quantity}</small></span><b>{formatVnd(item.unitPriceVnd * item.quantity)}</b></div>)}{order.items.length > 2 && <small>+ {order.items.length - 2} sản phẩm khác</small>}</div><div className="customer-order-card-foot"><span>{new Date(order.createdAt).toLocaleDateString("vi-VN")}{order.shipment?.trackingCode ? " · " + order.shipment.trackingCode : ""}</span><strong>{formatVnd(order.totalVnd)}</strong><ChevronRight size={17}/></div></button>)}</div>}
        {orders.data && orders.data.meta && orders.data.meta.totalPages > 1 && <nav className="customer-order-pagination" aria-label="Phân trang đơn hàng"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16}/>Trước</button><span>Trang {page} / {orders.data.meta.totalPages}</span><button type="button" disabled={page >= orders.data.meta.totalPages} onClick={() => setPage(page + 1)}>Sau<ChevronRight size={16}/></button></nav>}
        {selectedId && <div className="customer-order-detail-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) closeOrder(); }}><article className="customer-order-detail" role="dialog" aria-modal="true" aria-labelledby="customer-order-detail-title"><button type="button" className="customer-order-detail-close" aria-label="Đóng" onClick={closeOrder}><X size={18}/></button>{selected.isPending ? <div className="account-loading"><LoaderCircle className="spin" size={20}/>Đang tải chi tiết</div> : selected.isError ? <div className="customer-auth-alert">{selected.error.message}</div> : selected.data && <><button type="button" className="customer-order-back" onClick={closeOrder}><ArrowLeft size={15}/>Quay lại đơn mua</button><header><div><span className="eyebrow">ĐƠN {selected.data.code}</span><h2 id="customer-order-detail-title">Chi tiết đơn hàng</h2></div><strong className={statusClass(selected.data.orderStatus)}>{labels[selected.data.orderStatus] ?? selected.data.orderStatus}</strong></header><div className={"customer-order-progress progress-" + selected.data.orderStatus.toLowerCase()}><span><i/><b>Đã đặt</b></span><span><i/><b>Đang chuẩn bị</b></span><span><i/><b>Đang giao</b></span><span><i/><b>Đã nhận</b></span></div><section><h3>Sản phẩm</h3>{selected.data.items.map((item) => <div className="customer-order-item-detail" key={item.id}>
          <div className="customer-order-line"><span>{item.productName}<small>{item.variantName ?? ""} · Số lượng {item.quantity}</small></span><strong>{formatVnd(item.unitPriceVnd * item.quantity)}</strong></div>
          {selected.data?.orderStatus === "DELIVERED" && <OrderItemReview orderId={selectedId} item={item}/>}
        </div>)}</section><section><h3>Giao đến</h3><p>{[selected.data.addressDetail, selected.data.ward, selected.data.district, selected.data.province].filter(Boolean).join(", ")}</p></section><footer><span>Tổng thanh toán</span><strong>{formatVnd(selected.data.totalVnd)}</strong></footer>{selected.data.shipment?.trackingCode && <div className="customer-order-shipment"><Truck size={17}/><span>Mã vận đơn {selected.data.shipment.trackingCode}<small>{selected.data.shipment.provider} · {selected.data.shipment.status}</small></span></div>}</>}</article></div>}
      </section>
    </div>
  </main>;
}
