import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { api } from "../lib/api";

export function PasswordRecoveryPage({ mode }: { mode: "forgot" | "reset" }) {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const recovery = useMutation({
    mutationFn: () => mode === "forgot" ? api.forgotPassword(email.trim()) : api.resetPassword(token, password),
    onSuccess: () => { setPassword(""); setConfirmation(""); },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Không thể thực hiện yêu cầu. Vui lòng thử lại."),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (mode === "reset" && password !== confirmation) {
      setError("Mật khẩu xác nhận chưa khớp.");
      return;
    }
    recovery.mutate();
  }

  const isReset = mode === "reset";
  return <main className="customer-auth-page"><section className="customer-auth-panel">
    <Link to="/" className="customer-auth-brand"><span className="wordmark-mark">K</span><span>Konyappi Shop<small>LIGHTING & LIVING</small></span></Link>
    <span className="eyebrow">TÀI KHOẢN KHÁCH HÀNG</span>
    <h1>{isReset ? "Đặt lại mật khẩu" : "Quên mật khẩu"}</h1>
    <p className="customer-auth-lead">{isReset ? "Nhập mật khẩu mới cho tài khoản của bạn." : "Nhập email tài khoản để nhận hướng dẫn đặt lại mật khẩu."}</p>
    {recovery.isSuccess ? <div className="customer-auth-notice" role="status">{isReset ? "Đã đặt lại mật khẩu. Bạn có thể đăng nhập bằng mật khẩu mới." : "Nếu tài khoản có mật khẩu, hướng dẫn đặt lại sẽ được gửi tới email của bạn. Hãy kiểm tra cả thư mục thư rác."}</div> : <>
      {error && <div className="customer-auth-alert" role="alert">{error}</div>}
      {isReset && !token ? <div className="customer-auth-alert" role="alert">Liên kết không hợp lệ. Vui lòng yêu cầu liên kết mới.</div> : <form className="customer-auth-form" onSubmit={submit}>
        {isReset ? <>
          <label>Mật khẩu mới<input type="password" autoComplete="new-password" minLength={8} maxLength={200} value={password} onChange={(event) => setPassword(event.target.value)} required/><small>Tối thiểu 8 ký tự</small></label>
          <label>Xác nhận mật khẩu<input type="password" autoComplete="new-password" minLength={8} maxLength={200} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required/></label>
        </> : <label>Email<input type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} required/></label>}
        <button className="button button-dark full-button" disabled={recovery.isPending}>{recovery.isPending ? "Đang xử lý…" : isReset ? "Đặt lại mật khẩu" : "Gửi hướng dẫn"}</button>
      </form>}
    </>}
    {isReset && !recovery.isSuccess && <p className="customer-auth-switch"><Link to="/forgot-password">Yêu cầu liên kết mới</Link></p>}
    <p className="customer-auth-switch"><Link to="/login">Quay lại đăng nhập</Link></p>
  </section></main>;
}
