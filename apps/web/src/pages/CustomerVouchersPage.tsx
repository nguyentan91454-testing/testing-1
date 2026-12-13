import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Tag, Trash2 } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { AccountSettingsSidebar } from "../components/AccountSettingsSidebar";
import { usePageMeta } from "../hooks/usePageMeta";
import { ApiError, api, type Customer } from "../lib/api";
import "./CustomerVouchersPage.css";

export function CustomerVouchersPage() {
  usePageMeta("Kho voucher", "Lưu và sử dụng mã giảm giá cho giỏ hàng của bạn.");
  const customer = useQuery({ queryKey: ["customer"], queryFn: api.customer, retry: false });
  if (customer.isPending) return <main className="wrap account-loading"><LoaderCircle className="spin" size={20}/>Đang tải tài khoản</main>;
  if (customer.error instanceof ApiError && customer.error.status === 401) return <Navigate to="/login?next=%2Faccount%2Fvouchers" replace/>;
  if (customer.isError || !customer.data) return <main className="wrap account-page"><div className="customer-auth-alert" role="alert">Không thể tải thông tin tài khoản. <button type="button" className="bare-button" onClick={() => void customer.refetch()}>Thử lại</button></div></main>;
  return <VoucherWallet key={customer.data.id} customer={customer.data}/>;
}

function readCodes(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter((code): code is string => typeof code === "string" && code.length <= 64) : [];
  } catch {
    return [];
  }
}

function VoucherWallet({ customer }: { customer: Customer }) {
  const storageKey = "konyappi:vouchers:" + customer.id;
  const [codes, setCodes] = useState(() => readCodes(storageKey));
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const cart = useQuery({ queryKey: ["cart"], queryFn: api.cart });
  const apply = useMutation({
    mutationFn: api.applyCoupon,
    onSuccess: (value) => {
      queryClient.setQueryData(["cart"], value);
      setError("");
      setMessage("Đã áp dụng mã vào giỏ hàng. Điều kiện sẽ được kiểm tra lại khi đặt hàng.");
    },
    onError: (reason) => { setMessage(""); setError(reason.message); },
  });

  function updateCodes(next: string[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setCodes(next);
      return true;
    } catch {
      setError("Không thể lưu mã trên trình duyệt này. Hãy kiểm tra cài đặt lưu trữ.");
      return false;
    }
  }

  function saveCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = code.trim().toUpperCase();
    if (!normalized) return;
    setError("");
    if (codes.includes(normalized)) { setMessage("Mã này đã có trong kho."); return; }
    if (updateCodes([normalized, ...codes])) { setCode(""); setMessage("Đã lưu mã. Chọn Áp dụng để kiểm tra với giỏ hàng."); }
  }

  return <main className="wrap account-page voucher-page"><div className="address-settings-layout">
    <AccountSettingsSidebar customer={customer} active="vouchers"/>
    <section className="address-settings-content voucher-content">
      <div className="breadcrumbs"><Link to="/">Trang chủ</Link><span>/</span><span>Kho voucher</span></div>
      <header className="voucher-heading"><h1>Kho voucher</h1><p>Lưu mã giảm giá bạn có và áp dụng khi mua sắm.</p></header>
      <form className="voucher-form" onSubmit={saveCode}>
        <label htmlFor="voucher-code">Mã giảm giá</label>
        <div><input id="voucher-code" value={code} onChange={(event) => setCode(event.target.value)} maxLength={64} placeholder="Nhập mã voucher"/><button className="button button-dark" type="submit" disabled={!code.trim()}>Lưu mã</button></div>
        <p>Mã được lưu trên trình duyệt này và kiểm tra khi áp dụng.</p>
      </form>
      {message && <div className="customer-auth-notice" role="status">{message}</div>}
      {error && <div className="customer-auth-alert" role="alert">{error}</div>}
      {cart.data?.coupon && <div className="voucher-current"><Tag size={16}/><span>Đang dùng trong giỏ hàng <strong>{cart.data.coupon.code}</strong>{cart.data.coupon.requiresCheckoutValidation && <small>Điều kiện sẽ được xác nhận khi đặt hàng.</small>}</span></div>}
      <div className="voucher-list-heading"><h2>Mã đã lưu</h2><span>{codes.length} mã</span></div>
      {cart.isError && <div className="customer-auth-alert" role="alert">Không thể tải giỏ hàng. <button className="bare-button" type="button" onClick={() => void cart.refetch()}>Thử lại</button></div>}
      {codes.length === 0 ? <div className="voucher-empty"><Tag size={27}/><strong>Chưa có mã nào được lưu</strong><p>Nhập mã bạn nhận được để lưu tại đây.</p></div> : <div className="voucher-list">{codes.map((item) => <article className="voucher-card" key={item}>
        <span className="voucher-icon"><Tag size={21}/></span><div className="voucher-card-info"><strong>{item}</strong><span>{cart.data?.coupon?.code === item ? "Đang áp dụng trong giỏ hàng" : "Kiểm tra điều kiện khi áp dụng"}</span></div>
        <div className="voucher-actions"><button className="button button-outline" type="button" disabled={apply.isPending || cart.isPending || cart.isError || cart.data?.coupon?.code === item} onClick={() => { setError(""); setMessage(""); apply.mutate(item); }}>{apply.isPending && apply.variables === item ? "Đang áp dụng…" : cart.data?.coupon?.code === item ? "Đã áp dụng" : "Áp dụng"}</button><button className="voucher-remove" type="button" aria-label={"Xóa mã " + item} onClick={() => { setMessage(""); setError(""); updateCodes(codes.filter((saved) => saved !== item)); }}><Trash2 size={17}/></button></div>
      </article>)}</div>}
      <Link className="voucher-cart-link" to="/cart">Xem giỏ hàng</Link>
    </section>
  </div></main>;
}
