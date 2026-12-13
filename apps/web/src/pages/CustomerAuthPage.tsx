import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, LoaderCircle, ShieldCheck } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, type Customer, type RegistrationResult } from "../lib/api";
import { z } from "zod";
import { firebaseConfigured, firebaseErrorMessage, signInWithFirebaseGoogle } from "../lib/firebase";

type AuthField = "name" | "email" | "password";
type AuthFieldErrors = Partial<Record<AuthField, string>>;

const emailSchema = z.string().trim().email("Email chưa đúng định dạng. Ví dụ: ten@email.com.").max(254, "Email không được dài quá 254 ký tự.");
const passwordSchema = z.string().min(8, "Mật khẩu cần có ít nhất 8 ký tự.").max(200, "Mật khẩu không được dài quá 200 ký tự.");
const loginSchema = z.object({ email: emailSchema, password: passwordSchema });
const registerSchema = loginSchema.extend({ name: z.string().trim().min(2, "Họ và tên cần có ít nhất 2 ký tự.").max(120, "Họ và tên không được dài quá 120 ký tự.") });

function authIssueMessage(field: AuthField, code: string) {
  if (field === "email") {
    if (code === "too_big") return "Email không được dài quá 254 ký tự.";
    return "Email chưa đúng định dạng. Ví dụ: ten@email.com.";
  }
  if (field === "password") {
    if (code === "too_big") return "Mật khẩu không được dài quá 200 ký tự.";
    return "Mật khẩu cần có ít nhất 8 ký tự.";
  }
  if (code === "too_big") return "Họ và tên không được dài quá 120 ký tự.";
  return "Họ và tên cần có ít nhất 2 ký tự.";
}

export function CustomerAuthPage({ mode }: { mode: "login" | "register" }) {
  const isRegister = mode === "register";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [notice, setNotice] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const params = new URLSearchParams(location.search);
  const next = params.get("next");
  const destination = next?.startsWith("/") && !next.startsWith("//") && !/[\\\u0000-\u0020\u007f]/.test(next) ? next : "/";
  const customer = useQuery({ queryKey: ["customer"], queryFn: api.customer, retry: false });
  const auth = useMutation({
    mutationFn: async (): Promise<Customer | RegistrationResult> => isRegister ? api.customerRegister({ name: name.trim(), email: email.trim(), password }) : api.customerLogin({ email: email.trim(), password }),
    onSuccess: (user) => {
      if ("verificationRequired" in user) {
        setNotice(user.emailSent ? "Đăng ký thành công. Vui lòng kiểm tra email để xác minh tài khoản trước khi đăng nhập." : "Tài khoản đã được tạo nhưng chưa thể gửi email xác minh. Vui lòng yêu cầu gửi lại email sau.");
        setPassword("");
        return;
      }
      queryClient.setQueryData(["customer"], user);
      queryClient.removeQueries({ queryKey: ["auth-providers"] });
      queryClient.resetQueries({ queryKey: ["cart"] });
      navigate(destination, { replace: true });
    },
    onError: (reason) => {
      if (reason instanceof ApiError && reason.code === "VALIDATION_ERROR" && reason.issues?.length) {
        const nextErrors: AuthFieldErrors = {};
        for (const issue of reason.issues) {
          const field = issue.path[0];
          if ((field === "name" || field === "email" || field === "password") && !nextErrors[field]) {
            nextErrors[field] = authIssueMessage(field, issue.code);
          }
        }
        if (Object.keys(nextErrors).length) {
          setFieldErrors(nextErrors);
          setError("");
          return;
        }
      }
      setError(reason instanceof Error ? reason.message : "Không thể đăng nhập. Vui lòng thử lại.");
    },
  });
  const resend = useMutation({
    mutationFn: () => api.resendVerification(email),
    onSuccess: () => { setError(""); setNotice("Nếu email tồn tại và cần xác minh, liên kết mới sẽ được gửi đến bạn. Vui lòng kiểm tra cả thư mục thư rác."); },
    onError: (reason) => setError(reason instanceof Error ? reason.message : "Chưa thể gửi lại email xác minh."),
  });
  const firebaseLogin = useMutation({
    mutationFn: async () => api.customerFirebase(await signInWithFirebaseGoogle()),
    onSuccess: ({ isNewAccount, ...user }) => {
      queryClient.setQueryData(["customer"], user);
      queryClient.removeQueries({ queryKey: ["auth-providers"] });
      queryClient.resetQueries({ queryKey: ["cart"] });
      navigate(isNewAccount ? "/account/edit?welcome=true" : destination, { replace: true });
    },
    onError: (reason) => setError(reason instanceof ApiError ? reason.message : firebaseErrorMessage(reason)),
  });

  if (customer.data && !customer.isError) return <Navigate to={firebaseLogin.data?.isNewAccount ? "/account/edit?welcome=true" : destination} replace />;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setFieldErrors({});
    const validation = isRegister
      ? registerSchema.safeParse({ name, email, password })
      : loginSchema.safeParse({ email, password });
    if (!validation.success) {
      const nextErrors: AuthFieldErrors = {};
      for (const issue of validation.error.issues) {
        const field = issue.path[0];
        if ((field === "name" || field === "email" || field === "password") && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      return;
    }
    auth.mutate();
  }

  const errorCode = auth.error instanceof ApiError ? auth.error.code : undefined;
  const showResend = Boolean(notice) || errorCode === "EMAIL_NOT_VERIFIED" || errorCode === "EMAIL_ALREADY_REGISTERED";
  return <main className="customer-auth-page"><section className="customer-auth-panel">
    <Link to="/" className="customer-auth-brand"><span className="wordmark-mark">K</span><span>Konyappi Shop<small>LIGHTING & LIVING</small></span></Link>
    <span className="eyebrow">TÀI KHOẢN KHÁCH HÀNG</span>
    <h1>{isRegister ? "Tạo tài khoản" : "Đăng nhập"}</h1>
    <p className="customer-auth-lead">{isRegister ? "Tạo tài khoản để lưu thông tin và theo dõi trải nghiệm mua sắm." : "Đăng nhập để tiếp tục trải nghiệm mua sắm của bạn."}</p>
    {params.get("email_verified") === "success" && <div className="customer-auth-notice" role="status">Email đã được xác minh. Bạn có thể đăng nhập.</div>}
    {notice && <div className="customer-auth-notice" role="status">{notice}</div>}
    {error && <div className="customer-auth-alert" role="alert">{error}</div>}
    {errorCode === "CREDENTIALS_NOT_SET" && <button type="button" className="customer-google-button auth-quick-google" disabled={firebaseLogin.isPending || !firebaseConfigured()} onClick={() => { setError(""); firebaseLogin.mutate(); }}><GoogleMark/><span>Đăng nhập bằng Google</span></button>}
    <form className="customer-auth-form" onSubmit={submit} noValidate>
      {isRegister && <label>Họ và tên<input autoComplete="name" value={name} onChange={(event) => { setName(event.target.value); setFieldErrors((current) => ({ ...current, name: undefined })); }} minLength={2} maxLength={120} required aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? "customer-auth-name-error" : undefined} />{fieldErrors.name && <small className="customer-auth-field-error" id="customer-auth-name-error">{fieldErrors.name}</small>}</label>}
      <label>Email<input autoComplete="email" type="email" value={email} onChange={(event) => { setEmail(event.target.value); setFieldErrors((current) => ({ ...current, email: undefined })); }} maxLength={254} required aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? "customer-auth-email-error" : undefined} />{fieldErrors.email && <small className="customer-auth-field-error" id="customer-auth-email-error">{fieldErrors.email}</small>}</label>
      <label>Mật khẩu<input autoComplete={isRegister ? "new-password" : "current-password"} type="password" value={password} onChange={(event) => { setPassword(event.target.value); setFieldErrors((current) => ({ ...current, password: undefined })); }} minLength={8} maxLength={200} required aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? "customer-auth-password-error" : isRegister ? "customer-auth-password-hint" : undefined} />{fieldErrors.password ? <small className="customer-auth-field-error" id="customer-auth-password-error">{fieldErrors.password}</small> : isRegister && <small id="customer-auth-password-hint">Tối thiểu 8 ký tự</small>}</label>
      {!isRegister && <Link to="/forgot-password">Quên mật khẩu?</Link>}
      <button className="button button-dark full-button" disabled={auth.isPending}>{auth.isPending && <LoaderCircle className="spin" size={17}/>}<span>{isRegister ? "Đăng ký" : "Đăng nhập"}</span><ArrowRight size={17}/></button>
    </form>
    {showResend && <button type="button" className="button button-outline auth-resend" disabled={resend.isPending} onClick={() => {
      if (!z.string().trim().email().max(254).safeParse(email).success) { setError("Vui lòng nhập email hợp lệ để gửi lại liên kết xác minh."); return; }
      resend.mutate();
    }}>{resend.isPending ? "Đang gửi…" : "Gửi lại email xác minh"}</button>}
    <div className="customer-auth-divider"><span>hoặc tiếp tục với</span></div>
    {!firebaseConfigured() && <p className="customer-auth-security" role="status">Đăng nhập Google chưa sẵn sàng. Hãy cấu hình Firebase Authentication trong file môi trường.</p>}
    <button type="button" className="customer-google-button" disabled={firebaseLogin.isPending || !firebaseConfigured()} onClick={() => { setError(""); firebaseLogin.mutate(); }}><GoogleMark/><span>{firebaseLogin.isPending ? "Đang kết nối với Google…" : "Tiếp tục với Google"}</span></button>
    <p className="customer-auth-switch">{isRegister ? "Đã có tài khoản?" : "Chưa có tài khoản?"} <Link to={`${isRegister ? "/login" : "/register"}?next=${encodeURIComponent(destination)}`}>{isRegister ? "Đăng nhập" : "Đăng ký"}</Link></p>
    <p className="customer-auth-security"><ShieldCheck size={15}/> Phiên đăng nhập được bảo vệ bằng cookie bảo mật.</p>
  </section></main>;
}

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.91c-.58 2.96-2.26 5.48-4.73 7.18l7.66 5.95c4.47-4.13 7.14-10.2 7.14-17.6Z"/><path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.2A23.9 23.9 0 0 0 0 24c0 3.88.93 7.57 2.56 10.78l7.97-6.19Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.66-5.95c-2.13 1.43-4.86 2.28-8.25 2.28-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.2C6.51 42.62 14.62 48 24 48Z"/></svg>;
}
