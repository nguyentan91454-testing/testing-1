import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, NavLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Bell, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, ClipboardList, CreditCard, FileText, Image, LayoutDashboard, Lightbulb, LoaderCircle, LogOut, Menu, MessageCircle, Package, Plus, RefreshCw, Search, Settings, ShieldCheck, ShoppingCart, SlidersHorizontal, Tag, Trash2, Truck, Wallet, X } from "lucide-react";
import { AdminApiError, adminRequest, adminUpload } from "../../lib/adminApi";
import { formatVnd } from "../../lib/format";

type AdminUser = { id: string; email: string; role: string };
type Section = "overview" | "products" | "orders" | "commerce" | "settings" | "chatbot" | "lighting";
type Envelope<T> = { data: T; meta?: { page: number; totalPages: number; total: number } };

const navGroups: Array<{ label: string; items: Array<{ id: Section; label: string; icon: typeof LayoutDashboard }> }> = [
  { label: "TỔNG QUAN", items: [{ id: "overview", label: "Tổng quan", icon: LayoutDashboard }] },
  { label: "VẬN HÀNH", items: [{ id: "products", label: "Sản phẩm", icon: Package }, { id: "orders", label: "Đơn hàng", icon: ClipboardList }, { id: "commerce", label: "Thương mại", icon: Tag }] },
  { label: "HỆ THỐNG", items: [{ id: "settings", label: "Cấu hình", icon: Settings }, { id: "chatbot", label: "Trợ lý AI", icon: MessageCircle }, { id: "lighting", label: "Định mức ánh sáng", icon: Lightbulb }] },
];
const statusLabels: Record<string, string> = { PENDING: "Chờ xác nhận", CONFIRMED: "Đã xác nhận", PACKING: "Đang đóng gói", SHIPPED: "Đang giao", DELIVERED: "Đã giao", CANCELLED: "Đã hủy", RETURNED: "Hoàn hàng", COMPLAINT: "Khiếu nại", DRAFT: "Bản nháp", ACTIVE: "Đang bán", ARCHIVED: "Đã lưu trữ", NEW: "Mới", IN_PROGRESS: "Đang xử lý", RESOLVED: "Đã giải quyết" };
const orderStatuses = ["PENDING", "CONFIRMED", "PACKING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED", "COMPLAINT"];
const orderTransitions: Record<string, string[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PACKING", "CANCELLED", "COMPLAINT"],
  PACKING: ["SHIPPED", "CANCELLED", "COMPLAINT"],
  SHIPPED: ["DELIVERED", "RETURNED", "COMPLAINT"],
  DELIVERED: ["COMPLAINT"],
  COMPLAINT: ["PACKING", "SHIPPED", "DELIVERED", "RETURNED"],
};

const attributeHelp: Record<string, string> = {
  lumen: "Quang thông, cho biết tổng lượng ánh sáng đèn phát ra. Đơn vị lm. Công cụ tính ánh sáng dùng thông số này để gợi ý đèn.",
  fixture_type: "Kiểu lắp đặt của đèn. Dùng các giá trị như pendant (đèn thả), ceiling (ốp trần), table (đèn bàn) hoặc wall (đèn tường).",
  max_hanging_length_mm: "Chiều dài dây thả tối đa tính bằng milimét. Dùng cùng chiều cao thân đèn để kiểm tra khoảng cách tới sàn.",
  fixture_height_mm: "Chiều cao thân đèn tính bằng milimét, không tính dây thả.",
  power_w: "Công suất tiêu thụ điện của thiết bị, tính bằng watt (W).",
  capacity_l: "Dung tích chứa của sản phẩm, tính bằng lít (L).",
  coverage_m2: "Diện tích phòng mà thiết bị được thiết kế để phục vụ, tính bằng mét vuông (m²).",
  color_palette: "Màu sắc hoặc nhóm màu chính của sản phẩm, dùng để mô tả và gợi ý sản phẩm phối hợp.",
  design_material: "Chất liệu chính cấu thành sản phẩm, ví dụ gỗ sồi, kim loại hoặc gốm.",
  companion_tags: "Danh sách từ khóa JSON để chatbot và hệ thống gợi ý tìm sản phẩm có công năng hoặc chủ đề liên quan.",
  room_type: "Mã không gian phù hợp, ví dụ phong-khach, phong-ngu hoặc bep.",
  anti_slip: "Cho biết sản phẩm có lớp hoặc thiết kế chống trượt hay không. Nhập true hoặc false.",
  app_control: "Cho biết thiết bị có thể điều khiển bằng ứng dụng hay không. Nhập true hoặc false.",
  burn_time_h: "Thời gian cháy dự kiến của nến trong điều kiện sử dụng thông thường, tính bằng giờ.",
  capacity_kg: "Khối lượng quần áo hoặc vật dụng tối đa thiết bị có thể xử lý, tính bằng kilôgam.",
  capacity_place_settings: "Số bộ chén đĩa máy rửa bát có thể rửa trong một chu trình.",
  cooking_zones: "Số vùng nấu của bếp.",
  noise_db: "Mức độ ồn của thiết bị khi hoạt động, tính bằng decibel (dB).",
  runtime_min: "Thời gian hoạt động dự kiến sau một lần sạc, tính bằng phút.",
  height_cm: "Chiều cao sản phẩm, tính bằng centimét.",
  width_cm: "Chiều rộng sản phẩm, tính bằng centimét.",
  length_cm: "Chiều dài sản phẩm, tính bằng centimét.",
  material: "Chất liệu cấu thành sản phẩm.",
  light_color: "Tông màu ánh sáng, ví dụ ánh sáng ấm, trung tính hoặc trắng.",
};

const attributeGroups: Record<string, string[]> = {
  lighting: ["lumen", "fixture_type", "light_color", "power_w", "max_hanging_length_mm", "fixture_height_mm", "color_palette", "design_material"],
  kitchen: ["power_w", "capacity_l", "capacity_place_settings", "cooking_zones", "color_palette", "design_material"],
  airCare: ["power_w", "coverage_m2", "noise_db", "runtime_min", "extraction_l_day", "tank_l", "color_palette", "design_material"],
  decor: ["color_palette", "design_material", "material", "width_cm", "height_cm", "length_cm", "light_color", "burn_time_h", "anti_slip"],
};

function recommendedAttributeKeys(categorySlugs: string[]) {
  const keys = new Set<string>();
  if (categorySlugs.some((slug) => slug.startsWith("den-"))) attributeGroups.lighting.forEach((key) => keys.add(key));
  if (categorySlugs.includes("kitchen-appliances")) attributeGroups.kitchen.forEach((key) => keys.add(key));
  if (categorySlugs.includes("air-care") || categorySlugs.includes("laundry-utility")) attributeGroups.airCare.forEach((key) => keys.add(key));
  if (categorySlugs.some((slug) => ["tabletop-decor", "wall-decor", "home-textiles", "aromatherapy-greenery", "accent-furniture"].includes(slug))) attributeGroups.decor.forEach((key) => keys.add(key));
  return keys;
}

function useToast() {
  const [message, setMessage] = useState("");
  useEffect(() => { if (!message) return; const timer = window.setTimeout(() => setMessage(""), 3600); return () => window.clearTimeout(timer); }, [message]);
  return { message, show: setMessage, toast: message ? <div className="admin-toast" role="status"><Check size={16}/>{message}</div> : null };
}

function useEscape(onEscape: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onEscape(); };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [enabled, onEscape]);
}

function useModalBodyLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [enabled]);
}

function useDialogFocus<T extends HTMLElement>(enabled = true) {
  const dialogRef = useRef<T>(null);
  useEffect(() => {
    if (!enabled) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const activeDialog: T = dialog;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = (): HTMLElement[] => Array.from(activeDialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'));
    focusable()[0]?.focus();
    function trapFocus(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (!elements.length) { event.preventDefault(); activeDialog.focus(); return; }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", trapFocus);
    return () => { document.removeEventListener("keydown", trapFocus); previousFocus?.focus(); };
  }, [enabled]);
  return dialogRef;
}

export function AdminPage({ loginOnly = false }: { loginOnly?: boolean }) {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [loginError, setLoginError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0);
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const section = useMemo<Section>(() => {
    const match = location.pathname.match(/^\/admin\/(products|orders|commerce|settings|chatbot|lighting)/);
    return (match?.[1] as Section | undefined) ?? "overview";
  }, [location.pathname]);

  useEffect(() => {
    let alive = true;
    adminRequest<AdminUser>("/admin/auth/me").then((value) => { if (alive) setUser(value); }).catch(() => { if (alive) setUser(null); }).finally(() => { if (alive) setChecking(false); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const statuses = ["PENDING", "CONFIRMED", "PACKING", "COMPLAINT"];
    Promise.all(statuses.map((status) => adminRequest<Envelope<unknown[]>>(`/admin/orders?page=1&limit=1&orderStatus=${status}`)))
      .then((results) => { if (active) setPendingOrdersCount(results.reduce((total, result) => total + (result.meta?.total ?? 0), 0)); })
      .catch(() => { if (active) setPendingOrdersCount(0); });
    return () => { active = false; };
  }, [user]);

  useEscape(() => { setMenuOpen(false); setUserMenuOpen(false); }, menuOpen || userMenuOpen);

  async function login(event: FormEvent) {
    event.preventDefault(); setLoggingIn(true); setLoginError("");
    try { const result = await adminRequest<AdminUser>("/admin/auth/login", "POST", { email, password }); setUser(result); navigate("/admin", { replace: true }); }
    catch (error) { setLoginError(error instanceof Error ? error.message : "Đăng nhập thất bại."); }
    finally { setLoggingIn(false); }
  }
  async function logout() { try { await adminRequest("/admin/auth/logout", "POST", {}); } finally { setUser(null); navigate("/admin/login", { replace: true }); } }

  if (checking) return <div className="admin-screen-loading"><LoaderCircle className="spin" size={20}/>Đang xác thực phiên quản trị</div>;
  if (user && loginOnly) return <Navigate to="/admin" replace/>;
  if (!user || loginOnly) return <div className="admin-login-page"><div className="admin-login-aside"><Link to="/" className="admin-brand"><span className="admin-brand-mark">K</span><span>Konyappi Shop<small>LIGHTING & LIVING</small></span></Link><div className="admin-login-copy"><span className="admin-kicker">KONYAPPI SHOP · QUẢN TRỊ</span><h1>Không gian vận hành<br/>của Konyappi Shop.</h1><p>Quản lý catalog, đơn hàng và trải nghiệm tư vấn trong một nơi.</p><div className="admin-login-stat"><ShieldCheck size={17}/><span>Phiên quản trị được bảo vệ bằng cookie HttpOnly</span></div></div><span className="admin-login-foot">© 2026 KONYAPPI SHOP</span></div><main className="admin-login-main"><form className="admin-login-form" onSubmit={login}><div className="admin-login-icon"><ShieldCheck size={20}/></div><span className="admin-kicker">KHU VỰC QUẢN TRỊ</span><h2>Đăng nhập</h2><p className="admin-muted">Dùng tài khoản quản trị đã được cấp.</p>{loginError && <div className="admin-alert admin-alert-error" role="alert">{loginError}</div>}<label className="admin-field">Email<input autoComplete="username" type="email" value={email} onChange={(e)=>setEmail(e.target.value)} required placeholder="admin@example.com"/></label><label className="admin-field">Mật khẩu<input autoComplete="current-password" type="password" value={password} onChange={(e)=>setPassword(e.target.value)} required placeholder="Nhập mật khẩu"/></label><button className="admin-button admin-button-primary admin-login-submit" disabled={loggingIn}>{loggingIn?<LoaderCircle className="spin" size={16}/>:null}Vào trang quản trị<ArrowRight size={16}/></button><Link className="admin-back-store" to="/">← Quay lại cửa hàng</Link></form></main></div>;

  const title = ({ overview: "Tổng quan", products: "Sản phẩm", orders: "Đơn hàng", commerce: "Thương mại", settings: "Cấu hình", chatbot: "Trợ lý AI", lighting: "Định mức ánh sáng" } satisfies Record<Section,string>)[section];
  return <div className="admin-shell"><aside id="admin-sidebar" className={`admin-sidebar ${menuOpen?"is-open":""}`}><Link to="/admin" className="admin-brand"><span className="admin-brand-mark">K</span><span>Konyappi Shop<small>ADMIN CONSOLE</small></span></Link><div className="admin-workspace"><div className="admin-workspace-mark">KS</div><div><strong>Konyappi Shop Store</strong><small>Môi trường thử nghiệm</small></div></div><nav className="admin-nav">{navGroups.map((group)=><div className="admin-nav-group" key={group.label}><span className="admin-nav-label">{group.label}</span>{group.items.map((item)=><NavLink key={item.id} to={item.id==="overview"?"/admin":`/admin/${item.id}`} end={item.id==="overview"} onClick={()=>setMenuOpen(false)} className={({isActive})=>`admin-nav-item ${isActive?"active":""}`}><item.icon size={17}/><span>{item.label}</span>{item.id==="orders"&&pendingOrdersCount>0&&<b className="admin-nav-count" aria-label={`${pendingOrdersCount} đơn cần xử lý`}>{pendingOrdersCount}</b>}</NavLink>)}</div>)}</nav><div className="admin-sidebar-bottom"><button className="admin-user" onClick={() => setUserMenuOpen((open) => !open)} aria-expanded={userMenuOpen}><span className="admin-avatar">{user.email.slice(0,1).toUpperCase()}</span><span className="admin-user-name"><strong>{user.email.split("@")[0]}</strong><small>Quản trị viên</small></span><ChevronDown size={16} aria-hidden="true"/></button>{userMenuOpen&&<div className="admin-user-menu"><span>{user.email}</span><button type="button" onClick={logout}><LogOut size={15}/>Đăng xuất</button></div>}</div></aside>{menuOpen&&<button className="admin-sidebar-scrim" aria-label="Đóng menu" onClick={()=>setMenuOpen(false)}/>}<div className="admin-main"><header className="admin-topbar"><button className="admin-icon-button admin-mobile-menu" onClick={()=>setMenuOpen(!menuOpen)} aria-label={menuOpen?"Đóng menu":"Mở menu"} aria-controls="admin-sidebar" aria-expanded={menuOpen}>{menuOpen?<X size={19}/>:<Menu size={19}/>}</button><div className="admin-breadcrumb"><span>Konyappi Shop</span><ChevronRight size={14}/><strong>{title}</strong></div><div className="admin-top-actions"><span className="admin-demo-chip"><i/>DEMO MODE</span><Link className="admin-icon-button admin-notifications" to="/admin/orders?status=PENDING" title="Đơn hàng cần xử lý" aria-label={`Đơn hàng cần xử lý: ${pendingOrdersCount}`}><Bell size={17}/>{pendingOrdersCount>0&&<b>{pendingOrdersCount}</b>}</Link><span className="admin-top-divider"/><button className="admin-top-user" onClick={() => setUserMenuOpen((open) => !open)} aria-label="Mở menu tài khoản" aria-expanded={userMenuOpen}><span className="admin-avatar">{user.email.slice(0,1).toUpperCase()}</span><ChevronDown size={14}/></button></div></header><main className="admin-content"><div className="admin-page-heading"><div><span className="admin-kicker">KONYAPPI SHOP / {title.toUpperCase()}</span><h1>{title}</h1><p>{sectionDescription(section)}</p></div>{section==="products"&&<button className="admin-button admin-button-primary" onClick={()=>navigate("/admin/products?create=1")}><Plus size={16}/>Thêm sản phẩm</button>}</div>{section==="overview"&&<Overview/ >}{section==="products"&&<Products toast={toast.show}/ >}{section==="orders"&&<Orders toast={toast.show}/ >}{section==="commerce"&&<Commerce toast={toast.show}/ >}{section==="settings"&&<SettingsPanel toast={toast.show}/ >}{section==="chatbot"&&<ChatPanel toast={toast.show}/ >}{section==="lighting"&&<LightingPanel toast={toast.show}/ >}</main></div>{toast.toast}</div>;
}

function sectionDescription(section: Section) { return ({ overview: "Theo dõi hiệu quả cửa hàng và các việc cần xử lý.", products: "Quản lý sản phẩm, biến thể, tồn kho và hình ảnh.", orders: "Theo dõi tiến trình xử lý và giao nhận đơn hàng.", commerce: "Quản lý danh mục, thương hiệu và mã khuyến mãi.", settings: "Điều chỉnh chính sách bán hàng và vận hành.", chatbot: "Theo dõi hội thoại, yêu cầu tư vấn và ngân sách AI.", lighting: "Cập nhật định mức lumen theo từng loại phòng." })[section]; }
function Panel({ title, action, children, className = "" }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) { return <section className={`admin-panel ${className}`}>{(title||action)&&<header className="admin-panel-head">{title&&<h2>{title}</h2>}{action}</header>}{children}</section>; }
function Notice({ error }: { error: unknown }) { return error ? <div className="admin-alert admin-alert-error" role="alert">{error instanceof AdminApiError && error.status===401 ? "Phiên quản trị đã hết hạn. Hãy đăng nhập lại." : error instanceof Error ? error.message : "Đã xảy ra lỗi."}</div> : null; }
function Loading() { return <div className="admin-loading"><LoaderCircle className="spin" size={19}/>Đang tải dữ liệu</div>; }
function Empty({ children }: { children: ReactNode }) { return <div className="admin-empty"><Package size={23}/><strong>{children}</strong></div>; }
function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (page:number)=>void }) { return <div className="admin-pagination"><span>Trang {page} / {Math.max(1,totalPages)}</span><div><button className="admin-icon-button" disabled={page<=1} onClick={()=>onChange(page-1)} aria-label="Trang trước"><ChevronLeft size={17}/></button><button className="admin-icon-button" disabled={page>=totalPages} onClick={()=>onChange(page+1)} aria-label="Trang sau"><ChevronRight size={17}/></button></div></div>; }
function ConfirmDialog({ title, description, confirmLabel, onCancel, onConfirm, busy = false }: { title: string; description: string; confirmLabel: string; onCancel: () => void; onConfirm: () => void; busy?: boolean }) {
  const dialogRef = useDialogFocus<HTMLElement>();
  useEscape(onCancel);
  useModalBodyLock(true);
  return <div className="admin-modal-backdrop"><section ref={dialogRef} tabIndex={-1} className="admin-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-confirm-title"><h2 id="admin-confirm-title">{title}</h2><p>{description}</p><div className="admin-confirm-actions"><button className="admin-button admin-button-secondary" type="button" onClick={onCancel} disabled={busy}>Hủy</button><button className="admin-button admin-button-danger" type="button" onClick={onConfirm} disabled={busy}>{busy&&<LoaderCircle className="spin" size={15}/>} {confirmLabel}</button></div></section></div>;
}
function Overview() {
  const [period,setPeriod]=useState(30); const [error,setError]=useState<unknown>();
  const [data,setData]=useState<any>(); const [orders,setOrders]=useState<any[]>([]);
  async function load(){setError(undefined);try{const to=new Date();const from=new Date();from.setDate(to.getDate()-(period-1));const query=new URLSearchParams({from:from.toISOString().slice(0,10),to:to.toISOString().slice(0,10)});const [summary,recent]=await Promise.all([adminRequest<any>(`/admin/reports/summary?${query}`),adminRequest<Envelope<any[]>>("/admin/orders?page=1&limit=6")]);setData(summary);setOrders(recent.data);}catch(e){setError(e);}}
  useEffect(()=>{void load();},[period]);
  const pending=data?.statusBreakdown?.filter((x:any)=>["PENDING","CONFIRMED","PACKING"].includes(x.status)).reduce((a:number,x:any)=>a+x.count,0)??0;
  return <><div className="admin-toolbar-row"><div className="admin-live"><i/>DỮ LIỆU CẬP NHẬT THEO KHOẢNG THỜI GIAN</div><select className="admin-select admin-period" value={period} onChange={e=>setPeriod(Number(e.target.value))}><option value={7}>7 ngày qua</option><option value={30}>30 ngày qua</option><option value={90}>90 ngày qua</option></select></div><Notice error={error}/><div className="admin-kpi-grid">{[{label:"Doanh thu",value:data?formatVnd(data.revenueVnd):"—",change:"Đơn không bị hủy",icon:Wallet,color:"green"},{label:"Đơn hàng",value:data?.orderCount??"—",change:`${pending} đơn cần xử lý`,icon:ShoppingCart,color:"orange"},{label:"Giảm giá",value:data?formatVnd(data.discountVnd):"—",change:"Tổng ưu đãi đã áp dụng",icon:Tag,color:"blue"},{label:"Giá trị đơn TB",value:data?.orderCount?formatVnd(Math.round(data.revenueVnd/data.orderCount)):"—",change:"Theo doanh thu thực ghi nhận",icon:CreditCard,color:"purple"}].map(k=><div className="admin-kpi" key={k.label}><div className="admin-kpi-top"><span>{k.label}</span><i className={`kpi-icon ${k.color}`}><k.icon size={17}/></i></div><strong>{k.value}</strong><small>{k.change}</small></div>)}</div><div className="admin-overview-grid"><Panel title="Doanh thu theo ngày" action={<span className="admin-chart-legend"><i/>Doanh thu</span>}><SalesChart rows={data?.salesByDay??[]}/></Panel><Panel title="Đơn theo trạng thái"><div className="admin-status-list">{(data?.statusBreakdown??[]).slice(0,6).map((row:any)=><div key={row.status}><span className={`status-dot status-${row.status.toLowerCase()}`}/><span>{statusLabels[row.status]??row.status}</span><strong>{row.count}</strong><div className="admin-status-track"><i style={{width:`${Math.max(5,100*row.count/Math.max(1,data.orderCount))}%`}}/></div></div>)}</div></Panel><Panel title="Đơn hàng gần đây" className="admin-recent-panel" action={<Link to="/admin/orders" className="admin-text-link">Tất cả đơn <ArrowRight size={14}/></Link>}><OrderTable rows={orders} compact onSelect={()=>{}}/></Panel><Panel title="Sản phẩm bán chạy" className="admin-top-products">{data?.topProducts?.length?<div className="admin-top-products-list">{data.topProducts.slice(0,5).map((p:any,i:number)=><div key={p.productName}><b>{String(i+1).padStart(2,"0")}</b><span>{p.productName}<small>{p.quantity} sản phẩm</small></span><strong>{formatVnd(p.revenueVnd)}</strong></div>)}</div>:<Empty>Chưa có dữ liệu bán hàng</Empty>}</Panel></div></>;
}
function SalesChart({ rows }: { rows:any[] }) { const values=rows.map(x=>Number(x.revenueVnd));const max=Math.max(...values,1); const points=values.map((v,i)=>`${values.length<2?0:i*100/(values.length-1)},${95-v/max*78}`).join(" ");return <div className="admin-chart-wrap">{rows.length?<><svg className="admin-chart" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Biểu đồ doanh thu"><defs><linearGradient id="sales-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#308269" stopOpacity=".22"/><stop offset="1" stopColor="#308269" stopOpacity="0"/></linearGradient></defs><path d={`M 0 100 L ${points} L 100 100 Z`} fill="url(#sales-fill)"/><polyline points={points} fill="none" stroke="#35856d" strokeWidth="1.6" vectorEffect="non-scaling-stroke"/>{rows.map((r,i)=><circle key={r.day} cx={rows.length<2?0:i*100/(rows.length-1)} cy={95-values[i]/max*78} r="1.1" fill="#fff" stroke="#35856d" strokeWidth=".8" vectorEffect="non-scaling-stroke"><title>{r.day}: {formatVnd(values[i])}</title></circle>)}</svg><div className="admin-chart-axis"><span>{rows[0]?.day}</span><span>{rows[Math.floor(rows.length/2)]?.day}</span><span>{rows.at(-1)?.day}</span></div></>:<Empty>Chưa có đơn trong khoảng này</Empty>}</div>; }

function Products({ toast }: { toast:(message:string)=>void }) {
  const [searchParams,setSearchParams]=useSearchParams();
  const page=Math.max(1,Number(searchParams.get("page")??1)); const q=searchParams.get("q")??""; const status=searchParams.get("status")??"";
  const [search,setSearch]=useState(q); const [rows,setRows]=useState<any[]>([]);const [meta,setMeta]=useState({total:0,totalPages:1});const [loading,setLoading]=useState(true);const [error,setError]=useState<unknown>();const [edit,setEdit]=useState<any|null|undefined>(searchParams.get("create")==="1"?null:undefined);const [archiveTarget,setArchiveTarget]=useState<any|null>(null);const [deleteTarget,setDeleteTarget]=useState<any|null>(null);const [deleting,setDeleting]=useState(false);const [categories,setCategories]=useState<any[]>([]);const [brands,setBrands]=useState<any[]>([]);const [spaces,setSpaces]=useState<any[]>([]);const [styles,setStyles]=useState<any[]>([]);const [attributeDefinitions,setAttributeDefinitions]=useState<any[]>([]);const requestSequence=useRef(0);
  useEffect(()=>setSearch(q),[q]);
  async function load(){const requestId=++requestSequence.current;setLoading(true);setError(undefined);try{const params=new URLSearchParams({page:String(page),limit:"12",...(q?{q}:{}),...(status?{status}:{})});const result=await adminRequest<Envelope<any[]>>(`/admin/products?${params}`);if(requestId!==requestSequence.current)return;setRows(result.data);setMeta(result.meta??{total:result.data.length,totalPages:1});}catch(e){if(requestId===requestSequence.current)setError(e);}finally{if(requestId===requestSequence.current)setLoading(false);}}
  useEffect(()=>{if(searchParams.get("create")!=="1")return;setEdit(null);const next=new URLSearchParams(searchParams);next.delete("create");setSearchParams(next,{replace:true});},[searchParams,setSearchParams]);
  useEffect(()=>{void load();},[page,q,status]);useEffect(()=>{adminRequest<any[]>("/admin/categories").then(setCategories).catch(()=>{});adminRequest<any[]>("/admin/brands").then(setBrands).catch(()=>{});adminRequest<any[]>("/spaces").then(setSpaces).catch(()=>{});adminRequest<any[]>("/styles").then(setStyles).catch(()=>{});adminRequest<any[]>("/admin/attribute-definitions").then(setAttributeDefinitions).catch(()=>{});},[]);
  function updateParams(values: Record<string,string|number|undefined>){const next=new URLSearchParams(searchParams);for(const [key,value] of Object.entries(values)){if(value===undefined||value==="")next.delete(key);else next.set(key,String(value));}setSearchParams(next);}
  async function archive(product:any){try{await adminRequest(`/admin/products/${product.id}`,"DELETE");toast("Đã lưu trữ sản phẩm");setArchiveTarget(null);void load();}catch(e){setError(e);}}
  async function removeProduct(product:any){setDeleting(true);setError(undefined);try{await adminRequest(`/admin/products/${product.id}/permanent`,"DELETE");setDeleteTarget(null);toast("Đã xóa hoàn toàn sản phẩm");await load();}catch(e){setDeleteTarget(null);setError(e);}finally{setDeleting(false);}}
  return <><div className="admin-toolbar-row"><form className="admin-search" onSubmit={e=>{e.preventDefault();updateParams({page:1,q:search.trim()||undefined});}}><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Tìm tên hoặc mã sản phẩm"/><button type="submit" aria-label="Tìm kiếm"><ArrowRight size={15}/></button></form><div className="admin-toolbar-actions"><label className="admin-filter-select"><SlidersHorizontal size={15}/><select value={status} onChange={e=>updateParams({page:1,status:e.target.value||undefined})}><option value="">Tất cả trạng thái</option><option value="ACTIVE">Đang bán</option><option value="DRAFT">Bản nháp</option><option value="ARCHIVED">Đã lưu trữ</option></select></label><button className="admin-button admin-button-secondary" onClick={()=>void load()} aria-label="Tải lại sản phẩm"><RefreshCw size={15}/></button></div></div><Panel title={`Sản phẩm · ${meta.total}`}><Notice error={error}/>{loading?<Loading/>:rows.length?<div className="admin-table-scroll"><table className="admin-table"><thead><tr><th>SẢN PHẨM</th><th>MÃ / BIẾN THỂ</th><th>GIÁ TỪ</th><th>TỒN KHO</th><th>TRẠNG THÁI</th><th></th></tr></thead><tbody>{rows.map(p=><tr key={p.id}><td><div className="admin-product-cell"><div className="admin-product-thumb">{p.images?.[0]?.url?<img src={p.images[0].url} alt=""/>:<Image size={17}/>}</div><span><strong>{p.name}</strong><small>{p.categories?.map((c:any)=>c.category.name).join(", ")||"Chưa phân loại"}</small></span></div></td><td><span className="admin-mono">{p.slug}</span><small className="admin-cell-sub">{p.variants?.length??0} biến thể</small></td><td><strong>{formatVnd(p.minPriceVnd)}</strong></td><td><span className={(p.variants??[]).reduce((sum:number,v:any)=>sum+v.stockQty,0)<5?"admin-stock-low":""}>{(p.variants??[]).reduce((sum:number,v:any)=>sum+v.stockQty,0)} sản phẩm</span></td><td><span className={`admin-status-pill status-pill-${String(p.status).toLowerCase()}`}><i/>{statusLabels[p.status]??p.status}</span></td><td><div className="admin-row-actions"><button className="admin-icon-button" title="Chỉnh sửa" aria-label={`Chỉnh sửa ${p.name}`} onClick={()=>void adminRequest<any>(`/admin/products/${p.id}`).then(setEdit).catch(setError)}><FileText size={16}/></button><button className="admin-icon-button danger" title="Lưu trữ" aria-label={`Lưu trữ ${p.name}`} onClick={()=>setArchiveTarget(p)}><X size={16}/></button><button type="button" className="admin-icon-button danger" title="Xóa hoàn toàn" aria-label={`Xóa hoàn toàn ${p.name}`} onClick={()=>setDeleteTarget(p)}><Trash2 size={16}/></button></div></td></tr>)}</tbody></table></div>:<Empty>Chưa có sản phẩm phù hợp</Empty>}<Pagination page={page} totalPages={meta.totalPages} onChange={(nextPage)=>updateParams({page:nextPage})}/></Panel>{edit!==undefined&&<ProductEditor product={edit} categories={categories} brands={brands} spaces={spaces} styles={styles} attributeDefinitions={attributeDefinitions} onClose={()=>setEdit(undefined)} onSaved={()=>{setEdit(undefined);toast(edit?"Đã cập nhật sản phẩm":"Đã tạo sản phẩm");void load();}}/>}{archiveTarget&&<ConfirmDialog title="Lưu trữ sản phẩm" description={`“${archiveTarget.name}” sẽ bị ẩn khỏi cửa hàng.`} confirmLabel="Lưu trữ" onCancel={()=>setArchiveTarget(null)} onConfirm={()=>void archive(archiveTarget)}/>}{deleteTarget&&<ConfirmDialog title="Xóa hoàn toàn sản phẩm?" description={`Sản phẩm “${deleteTarget.name}” cùng các biến thể, ảnh và đánh giá liên quan sẽ bị xóa vĩnh viễn. Bạn có chắc chắn muốn tiếp tục?`} confirmLabel="Xóa hoàn toàn" busy={deleting} onCancel={()=>{if(!deleting)setDeleteTarget(null);}} onConfirm={()=>{if(!deleting)void removeProduct(deleteTarget);}}/>}</>;
}
function ProductEditor({ product,categories,brands,spaces,styles,attributeDefinitions,onClose,onSaved }: {product:any|null;categories:any[];brands:any[];spaces:any[];styles:any[];attributeDefinitions:any[];onClose:()=>void;onSaved:()=>void}) {
  const [form,setForm]=useState<any>({slug:product?.slug??"",name:product?.name??"",description:product?.description??"",warrantyMonths:product?.warrantyMonths??12,status:product?.status??"DRAFT",brandId:product?.brandId??"",categoryIds:product?.categories?.map((x:any)=>x.categoryId)??[],spaceIds:product?.spaces?.map((x:any)=>x.spaceId)??[],styleIds:product?.styles?.map((x:any)=>x.styleId)??[],attributes:Object.fromEntries((product?.attributes??[]).map((x:any)=>[x.attribute.key,x.attribute.type==="JSON"?JSON.stringify(x.value):x.value])),sku:product?.variants?.[0]?.sku??"",price:product?.variants?.[0]?.priceVnd??0,stock:product?.variants?.[0]?.stockQty??0,weightG:product?.variants?.[0]?.weightG??"",packLengthMm:product?.variants?.[0]?.packLengthMm??"",packWidthMm:product?.variants?.[0]?.packWidthMm??"",packHeightMm:product?.variants?.[0]?.packHeightMm??"",isFragile:product?.variants?.[0]?.isFragile??false,declaredValueVnd:product?.variants?.[0]?.declaredValueVnd??"",image:product?.images?.[0]?.url??"",imageAlt:product?.images?.[0]?.alt??""});
  const [variants,setVariants]=useState<any[]>(product?.variants?.map((v:any)=>({...v,comparePrice:v.compareAtPriceVnd??""}))??[]);
  const [newVariant,setNewVariant]=useState({sku:"",price:"",stock:"",weightG:"",packLengthMm:"",packWidthMm:"",packHeightMm:"",declaredValueVnd:"",isFragile:false});
  const [images,setImages]=useState<any[]>(product?.images?.map((image:any)=>({...image}))??[]);
  const [newImage,setNewImage]=useState({url:"",alt:""});
  const [imageFile,setImageFile]=useState<File|null>(null);
  const [uploadingImage,setUploadingImage]=useState(false);
  const [showAdvancedAttributes,setShowAdvancedAttributes]=useState(false);
  const [saving,setSaving]=useState(false);const[error,setError]=useState<unknown>();
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({});
  useEscape(onClose);
  useModalBodyLock(true);
  const dialogRef = useDialogFocus<HTMLFormElement>();
  const set=(key:string,value:any)=>setForm((old:any)=>({...old,[key]:value}));
  function clearFieldError(key:string){setFieldErrors((errors)=>{const next={...errors};delete next[key];return next;});}
  function focusFieldError(key:string){
    if(key.startsWith("attribute:"))setShowAdvancedAttributes(advancedAttributeDefinitions.some((definition:any)=>definition.key===key.slice(10)));
    requestAnimationFrame(()=>{
      const field=document.querySelector<HTMLElement>(`[data-field-key="${CSS.escape(key)}"] input, [data-field-key="${CSS.escape(key)}"] textarea, [data-field-key="${CSS.escape(key)}"] select, input[data-field-key="${CSS.escape(key)}"]`);
      const details=field?.closest("details");
      if(details)details.open=true;
      field?.focus();
    });
  }
  function focusFirstFieldError(errors:Record<string,string>){const first=Object.keys(errors)[0];if(first)focusFieldError(first);}
  function validateShippingFields(errors:Record<string,string>,prefix:string,values:any){
    const fields=[
      ["weightG","Khối lượng (g)",1],
      ["packLengthMm","Dài kiện (mm)",1],
      ["packWidthMm","Rộng kiện (mm)",1],
      ["packHeightMm","Cao kiện (mm)",1],
      ["declaredValueVnd","Giá trị khai báo",0],
    ] as const;
    for(const [key,label,minimum] of fields){
      const value=values[key];
      if(value===""||value===null||value===undefined)continue;
      if(!Number.isInteger(Number(value))||Number(value)<minimum)errors[`${prefix}${key}`]=`${label} phải là số nguyên ${minimum===0?"từ 0 trở lên":"lớn hơn 0"}.`;
    }
  }
  const categorySlugs = categories.filter((category:any) => form.categoryIds.includes(category.id)).map((category:any) => category.slug);
  const recommendedKeys = recommendedAttributeKeys(categorySlugs);
  const visibleAttributeDefinitions = attributeDefinitions.filter((definition:any) => recommendedKeys.has(definition.key));
  const advancedAttributeDefinitions = attributeDefinitions.filter((definition:any) => !recommendedKeys.has(definition.key));
  function validateForm() {
    const next:Record<string,string>={};
    if(form.name.trim().length<2) next.name="Tên sản phẩm cần có ít nhất 2 ký tự.";
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug.trim())||form.slug.trim().length<2||form.slug.trim().length>160) next.slug="Nhập slug dài 2–160 ký tự, chỉ gồm chữ thường, số và dấu gạch ngang giữa các từ.";
    if(!form.description.trim()) next.description="Hãy nhập mô tả sản phẩm.";
    for(const definition of attributeDefinitions){const value=form.attributes?.[definition.key];if(value===undefined||value==="")continue;try{if(definition.type==="JSON")JSON.parse(String(value));else if(definition.type==="NUMBER"&&!Number.isFinite(Number(value)))throw new Error();}catch{next["attribute:"+definition.key]=definition.type==="JSON"?"Thông số "+definition.label+" cần là JSON hợp lệ.":"Thông số "+definition.label+" cần là số hợp lệ.";}}
    const publishable=product ? form.status==="ACTIVE" : true;
    if(!product){
      if(!form.sku.trim()) next.sku="Nhập SKU cho biến thể đầu tiên.";
      if(String(form.price).trim()===""||!Number.isInteger(Number(form.price))||Number(form.price)<0) next.price="Nhập giá bán là số nguyên từ 0 trở lên.";
      if(String(form.stock).trim()===""||!Number.isInteger(Number(form.stock))||Number(form.stock)<0) next.stock="Nhập tồn kho là số nguyên từ 0 trở lên.";
    } else {
      variants.forEach((variant:any,index:number)=>{
        if(!variant.sku.trim()) next[`variant:${variant.id}:sku`]=`Biến thể ${index+1}: hãy nhập SKU.`;
        if(String(variant.priceVnd).trim()===""||!Number.isInteger(Number(variant.priceVnd))||Number(variant.priceVnd)<0) next[`variant:${variant.id}:price`]=`Biến thể ${index+1}: giá phải là số nguyên từ 0 trở lên.`;
        if(String(variant.stockQty).trim()===""||!Number.isInteger(Number(variant.stockQty))||Number(variant.stockQty)<0) next[`variant:${variant.id}:stock`]=`Biến thể ${index+1}: tồn kho phải là số nguyên từ 0 trở lên.`;
        if(variant.comparePrice!==""&&(!Number.isInteger(Number(variant.comparePrice))||Number(variant.comparePrice)<Number(variant.priceVnd))) next[`variant:${variant.id}:comparePrice`]=`Biến thể ${index+1}: giá so sánh phải bằng hoặc cao hơn giá bán.`;
         validateShippingFields(next,`variant:${variant.id}:`,variant);
      });
       if(newVariant.sku.trim())validateShippingFields(next,"newVariant:",newVariant);
      if(newVariant.sku.trim()&&(String(newVariant.price).trim()===""||!Number.isInteger(Number(newVariant.price))||Number(newVariant.price)<0)) next.newVariantPrice="Giá biến thể mới phải là số nguyên từ 0 trở lên.";
      if(newVariant.sku.trim()&&(String(newVariant.stock).trim()===""||!Number.isInteger(Number(newVariant.stock))||Number(newVariant.stock)<0)) next.newVariantStock="Tồn kho biến thể mới phải là số nguyên từ 0 trở lên.";
      if(publishable&&!variants.some((variant:any)=>variant.isAvailable)&&!newVariant.sku.trim()) next.variants="Để mở bán, hãy bật Cho phép bán cho ít nhất một biến thể.";
    }
    if(!product)validateShippingFields(next,"",form);
    setFieldErrors(next);
    if(Object.keys(next).length)focusFirstFieldError(next);
    return Object.keys(next).length===0;
  }
  async function uploadImage(productId: string) {
    if (!imageFile) return;
    setUploadingImage(true);
    try {
      const uploaded = await adminUpload<any>(`/admin/products/${productId}/images/upload`, imageFile, { alt: newImage.alt.trim() || form.name, sortOrder: String(images.length) });
      setImages((rows) => [...rows, uploaded]);
      setImageFile(null);
      setNewImage({ url: "", alt: "" });
    } finally {
      setUploadingImage(false);
    }
  }
  async function submit(event:FormEvent){event.preventDefault();setError(undefined);if(!validateForm())return;setSaving(true);setFieldErrors({});let requestStep="product";try{let id=product?.id;if(id){await adminRequest(`/admin/products/${id}`,"PATCH",{slug:form.slug,name:form.name,description:form.description,warrantyMonths:Number(form.warrantyMonths),status:form.status,brandId:form.brandId||null,categoryIds:form.categoryIds});}else{const created=await adminRequest<any>("/admin/products","POST",{slug:form.slug,name:form.name,description:form.description,warrantyMonths:Number(form.warrantyMonths),status:"DRAFT",brandId:form.brandId||null,categoryIds:form.categoryIds});id=created.id;}if(!product||spaces.length>0||styles.length>0)await adminRequest("/admin/products/"+id+"/taxonomy","PUT",{spaceIds:form.spaceIds,styleIds:form.styleIds});const attributeValues=attributeDefinitions.filter((definition:any)=>form.attributes?.[definition.key]!==undefined&&form.attributes?.[definition.key]!=="").map((definition:any)=>({key:definition.key,value:definition.type==="JSON"?JSON.parse(String(form.attributes[definition.key])):definition.type==="NUMBER"?Number(form.attributes[definition.key]):definition.type==="BOOLEAN"?form.attributes[definition.key]==="true":form.attributes[definition.key]}));if(!product||attributeDefinitions.length>0)await adminRequest("/admin/products/"+id+"/attributes","PUT",{attributes:attributeValues});if(product){requestStep="variant";for(const v of variants){await adminRequest(`/admin/variants/${v.id}`,"PATCH",{sku:v.sku,priceVnd:Number(v.priceVnd),compareAtPriceVnd:v.comparePrice===""?null:Number(v.comparePrice),stockQty:Number(v.stockQty),weightG:v.weightG===""?null:Number(v.weightG),packLengthMm:v.packLengthMm===""?null:Number(v.packLengthMm),packWidthMm:v.packWidthMm===""?null:Number(v.packWidthMm),packHeightMm:v.packHeightMm===""?null:Number(v.packHeightMm),isFragile:v.isFragile,declaredValueVnd:v.declaredValueVnd===""?null:Number(v.declaredValueVnd),isAvailable:v.isAvailable});}}else{requestStep="variant";if(!form.sku.trim())throw new Error("Nhập SKU cho biến thể đầu tiên.");await adminRequest(`/admin/products/${id}/variants`,"POST",{sku:form.sku,priceVnd:Number(form.price),stockQty:Number(form.stock),compareAtPriceVnd:null,weightG:form.weightG===""?null:Number(form.weightG),packLengthMm:form.packLengthMm===""?null:Number(form.packLengthMm),packWidthMm:form.packWidthMm===""?null:Number(form.packWidthMm),packHeightMm:form.packHeightMm===""?null:Number(form.packHeightMm),isFragile:form.isFragile,declaredValueVnd:form.declaredValueVnd===""?null:Number(form.declaredValueVnd),warehouseId:"default",isAvailable:true,optionValueIds:[]});}if(newVariant.sku.trim())await adminRequest(`/admin/products/${id}/variants`,"POST",{sku:newVariant.sku,priceVnd:Number(newVariant.price),stockQty:Number(newVariant.stock),compareAtPriceVnd:null,weightG:newVariant.weightG===""?null:Number(newVariant.weightG),packLengthMm:newVariant.packLengthMm===""?null:Number(newVariant.packLengthMm),packWidthMm:newVariant.packWidthMm===""?null:Number(newVariant.packWidthMm),packHeightMm:newVariant.packHeightMm===""?null:Number(newVariant.packHeightMm),isFragile:newVariant.isFragile,declaredValueVnd:newVariant.declaredValueVnd===""?null:Number(newVariant.declaredValueVnd),warehouseId:"default",isAvailable:true,optionValueIds:[]});for(const image of images){if(image.changed)await adminRequest(`/admin/images/${image.id}`,"PATCH",{url:image.url,alt:image.alt,sortOrder:image.sortOrder});}for(const image of images.filter((x:any)=>x.removed))await adminRequest(`/admin/images/${image.id}`,"DELETE");if(newImage.url.trim())await adminRequest(`/admin/products/${id}/images`,"POST",{url:newImage.url,alt:newImage.alt||form.name,kind:"product",sortOrder:images.length});if(!product&&form.image.trim())await adminRequest(`/admin/products/${id}/images`,"POST",{url:form.image,alt:form.imageAlt||form.name,kind:"product",sortOrder:0});await uploadImage(id);onSaved();}catch(e){
    if(e instanceof AdminApiError){
      const next:Record<string,string>={};
      for(const issue of e.issues??[]){const path=issue.path.map(String);const field=path[0]==="slug"?"slug":path[0]==="name"?"name":path[0]==="description"?"description":path[0]==="sku"?(product?"variant:"+variants[0]?.id+":sku":"sku"):path[0]==="priceVnd"?(product?"variant:"+variants[0]?.id+":price":"price"):path[0]==="stockQty"?(product?"variant:"+variants[0]?.id+":stock":"stock"):undefined;if(field)next[field]=field==="slug"?"Slug không hợp lệ hoặc đã được sử dụng. Hãy kiểm tra lại." : field==="sku"?"SKU không hợp lệ hoặc đã được sử dụng.":issue.message;}
      if(e.code==="ADMIN_DUPLICATE_VALUE"){const field=requestStep==="product"?"slug":product?"variant:"+variants[0]?.id+":sku":"sku";next[field]=requestStep==="product"?"Slug này đã được sử dụng. Hãy nhập slug khác.":"SKU này đã được sử dụng. Hãy nhập SKU khác."; if(e.message.toLowerCase().includes("slug"))next.slug="Slug này đã được sử dụng. Hãy nhập slug khác."; }
      if(e.code==="INVALID_COMPARE_PRICE"){const field=product?"variant:"+variants[0]?.id+":comparePrice":"comparePrice";next[field]="Giá so sánh phải bằng hoặc cao hơn giá bán."; }
      if(e.code==="PRODUCT_REQUIRES_VARIANT")next.variants="Để mở bán, hãy bật Cho phép bán cho ít nhất một biến thể.";
      if(Object.keys(next).length){setFieldErrors(next);setError(undefined);focusFirstFieldError(next);}else if(e.issues?.length){
        const labels:Record<string,string>={name:"Tên sản phẩm",slug:"Slug",description:"Mô tả",sku:"SKU",priceVnd:"Giá bán",stockQty:"Tồn kho",weightG:"Khối lượng (g)",packLengthMm:"Dài kiện (mm)",packWidthMm:"Rộng kiện (mm)",packHeightMm:"Cao kiện (mm)",declaredValueVnd:"Giá trị khai báo",compareAtPriceVnd:"Giá so sánh",warehouseId:"Kho",optionValueIds:"Tùy chọn biến thể"};
        setError(new Error(e.issues.map((issue)=>{const key=String(issue.path.at(-1)??"");const label=labels[key]??(key||"Biểu mẫu");const shippingMessages:Record<string,string>={weightG:"phải là số nguyên lớn hơn 0.",packLengthMm:"phải là số nguyên lớn hơn 0.",packWidthMm:"phải là số nguyên lớn hơn 0.",packHeightMm:"phải là số nguyên lớn hơn 0.",declaredValueVnd:"phải là số nguyên từ 0 trở lên."};return `${label}: ${shippingMessages[key]??issue.message}`;}).join(" ")));
      }else setError(e);
    }else setError(e);
  }finally{setSaving(false);}}
  return <div className="admin-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><form noValidate ref={dialogRef} tabIndex={-1} className="admin-editor-modal" role="dialog" aria-modal="true" aria-labelledby="product-editor-title" onSubmit={submit}><header className="admin-editor-head"><div><span className="admin-kicker">CATALOG / {product?"CHỈNH SỬA":"SẢN PHẨM MỚI"}</span><h2>{product?"Chỉnh sửa sản phẩm":"Thêm sản phẩm"}</h2></div><button type="button" className="admin-icon-button" onClick={onClose} aria-label="Đóng"><X size={20}/></button></header><div className="admin-editor-content"><Notice error={error}/>{Object.keys(fieldErrors).length>0&&<div className="admin-validation-summary" role="alert"><strong>Chưa thể lưu sản phẩm</strong><span>Kiểm tra các mục được đánh dấu bên dưới.</span><ul>{Object.entries(fieldErrors).map(([key,message])=><li key={key}><button type="button" onClick={()=>focusFieldError(key)}>{message}</button></li>)}</ul></div>}<div className="admin-form-section"><h3>Thông tin cơ bản</h3><div className="admin-form-grid"><label className="admin-field" data-field-key="name">Tên sản phẩm <em className="admin-required-mark">*</em><input aria-invalid={Boolean(fieldErrors.name)} required minLength={2} value={form.name} onChange={e=>{set("name",e.target.value);clearFieldError("name");}}/></label><label className="admin-field" data-field-key="slug">Slug <em className="admin-required-mark">*</em><input aria-invalid={Boolean(fieldErrors.slug)} required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={form.slug} onChange={e=>{set("slug",e.target.value);clearFieldError("slug");}}/></label><label className="admin-field admin-span-2" data-field-key="description">Mô tả <em className="admin-required-mark">*</em><textarea aria-invalid={Boolean(fieldErrors.description)} required rows={4} value={form.description} onChange={e=>{set("description",e.target.value);clearFieldError("description");}} placeholder="Tự mô tả công dụng, chất liệu, điểm nổi bật và cách sử dụng sản phẩm."/></label><label className="admin-field">Thương hiệu<select value={form.brandId} onChange={e=>set("brandId",e.target.value)}><option value="">Không có thương hiệu</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label className="admin-field">Bảo hành (tháng)<input type="number" min="0" max="120" value={form.warrantyMonths} onChange={e=>set("warrantyMonths",e.target.value)}/></label><label className="admin-field admin-span-2">Danh mục<select multiple value={form.categoryIds} onChange={e=>set("categoryIds",Array.from(e.target.selectedOptions,o=>o.value))}>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><small>Giữ Ctrl hoặc Command để chọn nhiều.</small></label><label className="admin-field">Không gian phù hợp<select multiple value={form.spaceIds} onChange={e=>set("spaceIds",Array.from(e.target.selectedOptions,o=>o.value))}>{spaces.map(space=><option key={space.id} value={space.id}>{space.name}</option>)}</select></label><label className="admin-field">Phong cách<select multiple value={form.styleIds} onChange={e=>set("styleIds",Array.from(e.target.selectedOptions,o=>o.value))}>{styles.map(style=><option key={style.id} value={style.id}>{style.name}</option>)}</select></label>{attributeDefinitions.length>0&&<div className="admin-field admin-span-2"><strong>Thông số kỹ thuật</strong><div className="admin-product-attributes">{visibleAttributeDefinitions.map((definition:any)=><label key={definition.key} data-field-key={"attribute:"+definition.key} className="admin-field"><span className="admin-attribute-label"><span>{definition.label}{definition.unit?" ("+definition.unit+")":""}</span><span className="admin-help-tip" tabIndex={0} aria-label={"Giải thích: "+(attributeHelp[definition.key]??("Thông số "+definition.label+" của sản phẩm. Hãy nhập giá trị theo đơn vị hiển thị, nếu có."))} data-tooltip={attributeHelp[definition.key]??("Thông số "+definition.label+" của sản phẩm. Hãy nhập giá trị theo đơn vị hiển thị, nếu có.")}><CircleHelp size={14}/></span></span><input value={definition.type==="JSON"&&typeof form.attributes?.[definition.key]!=="string"?JSON.stringify(form.attributes?.[definition.key]??""):form.attributes?.[definition.key]??""} onChange={e=>set("attributes",{...form.attributes,[definition.key]:e.target.value})} placeholder={definition.type==="NUMBER"?"Nhập số":definition.key}/></label>)}</div>{advancedAttributeDefinitions.length>0&&<details className="admin-advanced-fields" open={showAdvancedAttributes} onToggle={e=>setShowAdvancedAttributes(e.currentTarget.open)}><summary>Thông số nâng cao ({advancedAttributeDefinitions.length})</summary><div className="admin-product-attributes">{advancedAttributeDefinitions.map((definition:any)=><label key={definition.key} className="admin-field"><span className="admin-attribute-label"><span>{definition.label}{definition.unit?" ("+definition.unit+")":""}</span><span className="admin-help-tip" tabIndex={0} aria-label={"Giải thích: "+(attributeHelp[definition.key]??("Thông số "+definition.label+" của sản phẩm. Hãy nhập giá trị theo đơn vị hiển thị, nếu có."))} data-tooltip={attributeHelp[definition.key]??("Thông số "+definition.label+" của sản phẩm. Hãy nhập giá trị theo đơn vị hiển thị, nếu có.")}><CircleHelp size={14}/></span></span><input value={definition.type==="JSON"&&typeof form.attributes?.[definition.key]!=="string"?JSON.stringify(form.attributes?.[definition.key]??""):form.attributes?.[definition.key]??""} onChange={e=>set("attributes",{...form.attributes,[definition.key]:e.target.value})} placeholder={definition.type==="NUMBER"?"Nhập số":definition.key}/></label>)}</div></details>}</div>}{product&&<label className="admin-field" data-field-key="variants">Trạng thái<select value={form.status} onChange={e=>set("status",e.target.value)}><option value="DRAFT">Bản nháp</option><option value="ACTIVE">Đang bán</option><option value="ARCHIVED">Đã lưu trữ</option></select></label>}</div></div>{product?<div className="admin-form-section"><h3>Biến thể & tồn kho</h3><div className="admin-variant-list">{variants.map((v,index)=><div className="admin-variant-row" key={v.id}><div className="admin-variant-row-title"><strong>{v.sku}</strong><span>{v.isAvailable?"Đang bán":"Đã tắt"}</span></div><label className="admin-field" data-field-key={`variant:${v.id}:sku`}>SKU <em className="admin-required-mark">*</em><input aria-invalid={Boolean(fieldErrors[`variant:${v.id}:sku`])} value={v.sku} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,sku:e.target.value}:row))}/></label><label className="admin-field" data-field-key={`variant:${v.id}:price`}>Giá <em className="admin-required-mark">*</em><input aria-invalid={Boolean(fieldErrors[`variant:${v.id}:price`])} type="number" min="0" value={v.priceVnd} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,priceVnd:e.target.value}:row))}/></label><label className="admin-field" data-field-key={`variant:${v.id}:comparePrice`}>Giá so sánh<input aria-invalid={Boolean(fieldErrors[`variant:${v.id}:comparePrice`])} type="number" min="0" value={v.comparePrice} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,comparePrice:e.target.value}:row))}/></label><label className="admin-field" data-field-key={`variant:${v.id}:stock`}>Tồn kho <em className="admin-required-mark">*</em><input aria-invalid={Boolean(fieldErrors[`variant:${v.id}:stock`])} type="number" min="0" value={v.stockQty} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,stockQty:e.target.value}:row))}/></label><details className="admin-shipping-fields"><summary>Thông tin giao hàng</summary><div className="admin-shipping-grid"><label className="admin-field" data-field-key={`variant:${v.id}:weightG`}>Khối lượng (g)<input type="number" min="1" value={v.weightG??""} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,weightG:e.target.value}:row))}/></label><label className="admin-field" data-field-key={`variant:${v.id}:packLengthMm`}>Dài kiện (mm)<input type="number" min="1" value={v.packLengthMm??""} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,packLengthMm:e.target.value}:row))}/></label><label className="admin-field" data-field-key={`variant:${v.id}:packWidthMm`}>Rộng kiện (mm)<input type="number" min="1" value={v.packWidthMm??""} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,packWidthMm:e.target.value}:row))}/></label><label className="admin-field" data-field-key={`variant:${v.id}:packHeightMm`}>Cao kiện (mm)<input type="number" min="1" value={v.packHeightMm??""} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,packHeightMm:e.target.value}:row))}/></label><label className="admin-field" data-field-key={`variant:${v.id}:declaredValueVnd`}>Giá trị khai báo<input type="number" min="0" value={v.declaredValueVnd??""} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,declaredValueVnd:e.target.value}:row))}/></label><label className="admin-check-field"><input type="checkbox" checked={v.isFragile} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,isFragile:e.target.checked}:row))}/>Hàng dễ vỡ</label></div></details><label className="admin-check-field"><input type="checkbox" checked={v.isAvailable} onChange={e=>setVariants(rows=>rows.map((row,i)=>i===index?{...row,isAvailable:e.target.checked}:row))}/>Cho phép bán</label></div>)}</div><div className="admin-add-variant"><input aria-label="SKU biến thể mới" placeholder="SKU biến thể mới" value={newVariant.sku} onChange={e=>setNewVariant(v=>({...v,sku:e.target.value}))}/><input aria-label="Giá bán" placeholder="Giá VND" type="number" min="0" value={newVariant.price} onChange={e=>setNewVariant(v=>({...v,price:e.target.value}))}/><input aria-label="Tồn kho" placeholder="Tồn kho" type="number" min="0" value={newVariant.stock} onChange={e=>setNewVariant(v=>({...v,stock:e.target.value}))}/><details className="admin-shipping-fields"><summary>Thông tin giao hàng</summary><div className="admin-shipping-grid"><input data-field-key="newVariant:weightG" aria-label="Khối lượng (g)" placeholder="Khối lượng (g)" type="number" min="1" value={newVariant.weightG} onChange={e=>setNewVariant(v=>({...v,weightG:e.target.value}))}/><input data-field-key="newVariant:packLengthMm" aria-label="Dài kiện (mm)" placeholder="Dài kiện (mm)" type="number" min="1" value={newVariant.packLengthMm} onChange={e=>setNewVariant(v=>({...v,packLengthMm:e.target.value}))}/><input data-field-key="newVariant:packWidthMm" aria-label="Rộng kiện (mm)" placeholder="Rộng kiện (mm)" type="number" min="1" value={newVariant.packWidthMm} onChange={e=>setNewVariant(v=>({...v,packWidthMm:e.target.value}))}/><input data-field-key="newVariant:packHeightMm" aria-label="Cao kiện (mm)" placeholder="Cao kiện (mm)" type="number" min="1" value={newVariant.packHeightMm} onChange={e=>setNewVariant(v=>({...v,packHeightMm:e.target.value}))}/><input data-field-key="newVariant:declaredValueVnd" aria-label="Giá trị khai báo" placeholder="Giá trị khai báo" type="number" min="0" value={newVariant.declaredValueVnd} onChange={e=>setNewVariant(v=>({...v,declaredValueVnd:e.target.value}))}/><label className="admin-check-field"><input type="checkbox" checked={newVariant.isFragile} onChange={e=>setNewVariant(v=>({...v,isFragile:e.target.checked}))}/>Hàng dễ vỡ</label></div></details></div></div>:<div className="admin-form-section"><h3>Biến thể đầu tiên</h3><div className="admin-form-grid"><label className="admin-field" data-field-key="sku">SKU <em className="admin-required-mark">*</em><div className="admin-sku-input"><input aria-invalid={Boolean(fieldErrors.sku)} required value={form.sku} onChange={e=>set("sku",e.target.value)}/><button type="button" className="admin-sku-dice" aria-label="Tạo SKU ngẫu nhiên" title="Tạo SKU ngẫu nhiên" onClick={()=>{const bytes=new Uint8Array(3);crypto.getRandomValues(bytes);set("sku",'ORDER-'+Date.now().toString(36).toUpperCase()+'-'+Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('').toUpperCase())}}>⚄</button></div></label><label className="admin-field" data-field-key="price">Giá bán (VND) <em className="admin-required-mark">*</em><input aria-invalid={Boolean(fieldErrors.price)} required type="number" min="0" value={form.price} onChange={e=>set("price",e.target.value)}/></label><label className="admin-field" data-field-key="stock">Tồn kho <em className="admin-required-mark">*</em><input aria-invalid={Boolean(fieldErrors.stock)} required type="number" min="0" value={form.stock} onChange={e=>set("stock",e.target.value)}/></label><details className="admin-shipping-fields admin-span-2"><summary>Thông tin giao hàng</summary><div className="admin-shipping-grid"><label className="admin-field" data-field-key="weightG">Khối lượng (g)<input type="number" min="1" value={form.weightG} onChange={e=>set("weightG",e.target.value)}/></label><label className="admin-field" data-field-key="packLengthMm">Dài kiện (mm)<input type="number" min="1" value={form.packLengthMm} onChange={e=>set("packLengthMm",e.target.value)}/></label><label className="admin-field" data-field-key="packWidthMm">Rộng kiện (mm)<input type="number" min="1" value={form.packWidthMm} onChange={e=>set("packWidthMm",e.target.value)}/></label><label className="admin-field" data-field-key="packHeightMm">Cao kiện (mm)<input type="number" min="1" value={form.packHeightMm} onChange={e=>set("packHeightMm",e.target.value)}/></label><label className="admin-field" data-field-key="declaredValueVnd">Giá trị khai báo<input type="number" min="0" value={form.declaredValueVnd} onChange={e=>set("declaredValueVnd",e.target.value)}/></label><label className="admin-check-field"><input type="checkbox" checked={form.isFragile} onChange={e=>set("isFragile",e.target.checked)}/>Hàng dễ vỡ</label></div></details></div></div>}<div className="admin-form-section"><h3>Ảnh sản phẩm</h3>{product&&<div className="admin-image-list">{images.filter((image:any)=>!image.removed).map((image:any)=><div key={image.id} className="admin-image-row"><img src={image.url} alt=""/><input aria-label="URL ảnh" value={image.url} onChange={e=>setImages(rows=>rows.map((row:any)=>row.id===image.id?{...row,url:e.target.value,changed:true}:row))}/><input aria-label="Mô tả ảnh" value={image.alt??""} onChange={e=>setImages(rows=>rows.map((row:any)=>row.id===image.id?{...row,alt:e.target.value,changed:true}:row))}/><button className="admin-icon-button danger" type="button" aria-label="Xóa ảnh" onClick={()=>setImages(rows=>rows.map((row:any)=>row.id===image.id?{...row,removed:true}:row))}><X size={15}/></button></div>)}</div>}<div className="admin-image-upload-row"><label className="admin-field admin-span-2">Chọn ảnh từ máy<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>setImageFile(e.target.files?.[0]??null)}/></label>{imageFile&&<span className="admin-image-selected">{imageFile.name}</span>}<button type="button" className="admin-button admin-button-secondary" disabled={!product||!imageFile||uploadingImage} onClick={()=>{if(product)void uploadImage(product.id).catch(setError);}}>{uploadingImage?<LoaderCircle className="spin" size={14}/>:<Plus size={14}/>} {product?"Tải ảnh lên":"Ảnh sẽ tải khi lưu"}</button></div><div className="admin-form-grid"><label className="admin-field admin-span-2">{product?"Thêm URL ảnh":"URL ảnh đại diện"}<input type="url" value={product?newImage.url:form.image} onChange={e=>product?setNewImage(v=>({...v,url:e.target.value})):set("image",e.target.value)} placeholder="https://..."/></label><label className="admin-field admin-span-2">Mô tả ảnh<input value={product?newImage.alt:form.imageAlt} onChange={e=>product?setNewImage(v=>({...v,alt:e.target.value})):set("imageAlt",e.target.value)} placeholder="Đèn thả màu đồng trong phòng ăn"/></label></div></div></div><footer className="admin-editor-footer"><button className="admin-button admin-button-secondary" type="button" onClick={onClose}>Hủy</button><button className="admin-button admin-button-primary" disabled={saving}>{saving&&<LoaderCircle className="spin" size={15}/>}Lưu sản phẩm</button></footer></form></div>;
}

function OrderTable({ rows,onSelect,compact=false }: {rows:any[];onSelect?:(row:any)=>void;compact?:boolean}) {return <div className="admin-table-scroll"><table className="admin-table"><thead><tr><th>MÃ ĐƠN</th><th>KHÁCH HÀNG</th><th>NGÀY ĐẶT</th><th>THANH TOÁN</th><th>TỔNG TIỀN</th><th>TRẠNG THÁI</th>{!compact&&<th/>}</tr></thead><tbody>{rows.map(o=><tr key={o.id} onClick={compact?undefined:()=>onSelect?.(o)} onKeyDown={compact?undefined:(event)=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();onSelect?.(o);}}} tabIndex={compact?-1:0} className={compact?"":"admin-click-row"}><td><strong className="admin-order-code">{o.code}</strong></td><td><span>{o.customerName}</span><small className="admin-cell-sub">{o.phone}</small></td><td>{new Date(o.createdAt).toLocaleDateString("vi-VN")}</td><td><span className="admin-payment-type">{o.paymentMethod==="COD"?"COD":"VietQR"}</span><small className="admin-cell-sub">{statusLabels[o.paymentStatus]??o.paymentStatus}</small></td><td><strong>{formatVnd(o.totalVnd)}</strong></td><td><span className={`admin-status-pill status-pill-${String(o.orderStatus).toLowerCase()}`}><i/>{statusLabels[o.orderStatus]??o.orderStatus}</span></td>{!compact&&<td><ArrowRight size={16}/></td>}</tr>)}</tbody></table></div>;}
function Orders({ toast }: { toast:(message:string)=>void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? searchParams.get("orderStatus") ?? "";
  const [search, setSearch] = useState(q);
  const [rows, setRows] = useState<any[]>([]);
  const [meta, setMeta] = useState({ total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [detail, setDetail] = useState<any>();
  const requestSequence = useRef(0);

  useEffect(() => setSearch(q), [q]);
  function updateParams(values: Record<string, string | number | undefined>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined || value === "") next.delete(key); else next.set(key, String(value));
    }
    next.delete("orderStatus");
    setSearchParams(next);
  }
  async function load() {
    const requestId = ++requestSequence.current;
    setLoading(true);
    setError(undefined);
    try {
      const params = new URLSearchParams({ page: String(page), limit: "20", ...(q ? { q } : {}), ...(status ? { orderStatus: status } : {}) });
      const result = await adminRequest<Envelope<any[]>>(`/admin/orders?${params}`);
      if (requestId !== requestSequence.current) return;
      setRows(result.data);
      setMeta(result.meta ?? { total: result.data.length, totalPages: 1 });
    } catch (caught) { if (requestId === requestSequence.current) setError(caught); } finally { if (requestId === requestSequence.current) setLoading(false); }
  }
  useEffect(() => { void load(); }, [page, q, status]);
  async function open(order: any) {
    try { setDetail(await adminRequest(`/admin/orders/${order.id}`)); } catch (caught) { setError(caught); }
  }
  return <>
    <div className="admin-toolbar-row">
      <form className="admin-search" onSubmit={(event) => { event.preventDefault(); updateParams({ page: 1, q: search.trim() || undefined }); }}>
        <Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Mã đơn, tên hoặc số điện thoại"/><button type="submit" aria-label="Tìm kiếm"><ArrowRight size={15}/></button>
      </form>
      <label className="admin-filter-select"><SlidersHorizontal size={15}/><select value={status} onChange={(event) => updateParams({ page: 1, status: event.target.value || undefined })}><option value="">Tất cả trạng thái</option>{orderStatuses.map((item) => <option key={item} value={item}>{statusLabels[item]}</option>)}</select></label>
    </div>
    <Panel title={`Danh sách đơn · ${meta.total}`}>
      <Notice error={error}/>{loading ? <Loading/> : rows.length ? <OrderTable rows={rows} onSelect={open}/> : <Empty>Không tìm thấy đơn hàng</Empty>}
      <Pagination page={page} totalPages={meta.totalPages} onChange={(nextPage) => updateParams({ page: nextPage })}/>
    </Panel>
    {detail && <OrderDetail order={detail} onClose={() => setDetail(undefined)} onChanged={async (message) => { toast(message); setDetail(undefined); await load(); }}/ >}
  </>;
}
function ShipmentForm({ busy, error, onSubmit }: { busy:boolean; error:unknown; onSubmit:()=>void }) {
  const [config, setConfig] = useState<{ mode: "staging" | "unavailable"; ready: boolean }>();
  const [configError, setConfigError] = useState("");
  useEffect(() => {
    let active = true;
    adminRequest<{ mode: "staging" | "unavailable"; ready: boolean }>("/admin/shipping/config")
      .then((value) => { if (active) setConfig(value); })
      .catch((caught: unknown) => { if (active) setConfigError(caught instanceof Error ? caught.message : "Không tải được cấu hình vận chuyển."); });
    return () => { active = false; };
  }, []);
  if (!config) return <div className="admin-shipment-form"><small>{configError || "Đang tải cấu hình vận chuyển..."}</small></div>;
  return <div className="admin-shipment-form">
    <p>{config.mode === "staging" ? "GHN staging · vận đơn thử nghiệm, không phải đơn giao thật." : "GHN production chưa được cấu hình."}</p>
    {!config.ready && <p>Thêm GHN_TOKEN và GHN_SHOP_ID vào .env rồi khởi động lại API.</p>}
    <button type="button" className="admin-button admin-button-secondary" disabled={busy || !config.ready} onClick={onSubmit}><Truck size={15}/>{busy ? "Đang tạo..." : "Tạo mã thử GHN"}</button>
    <Notice error={error}/>
  </div>;
}

function OrderStatusControl({ current, busy, onSubmit }: { current:string; busy:boolean; onSubmit:(nextStatus:string, reasonCode?:string)=>void }) {
  const [nextStatus, setNextStatus] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const options = orderTransitions[current] ?? [];
  if (!options.length) return null;
  return <div className="admin-status-control"><select className="admin-select" value={nextStatus} onChange={(event) => { setNextStatus(event.target.value); setReasonCode(""); }} disabled={busy}><option value="">Đổi trạng thái...</option>{options.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}</select>{nextStatus === "RETURNED" && <input className="admin-status-reason" required value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} placeholder="Lý do hoàn hàng"/>}<button type="button" className="admin-button admin-button-primary" disabled={busy || !nextStatus || (nextStatus === "RETURNED" && !reasonCode.trim())} onClick={() => onSubmit(nextStatus, reasonCode.trim() || undefined)}>Cập nhật</button></div>;
}

function OrderDetail({ order, onClose, onChanged }: { order:any; onClose:()=>void; onChanged:(message:string)=>Promise<void> }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [confirmStatus, setConfirmStatus] = useState<{ status:string; reasonCode?:string } | null>(null);
  useEscape(onClose, !confirmStatus);
  useModalBodyLock(true);
  const dialogRef = useDialogFocus<HTMLElement>(!confirmStatus);
  async function status(nextStatus:string, reasonCode?:string) {
    setBusy(true);
    try { await adminRequest(`/admin/orders/${order.id}/status`, "PATCH", { nextStatus, ...(reasonCode ? { reasonCode } : {}) }); await onChanged("Đã cập nhật trạng thái đơn"); }
    catch (caught) { setError(caught); setBusy(false); }
  }
  function requestStatus(nextStatus:string, reasonCode?:string) {
    if (nextStatus === "CANCELLED" || nextStatus === "RETURNED") setConfirmStatus({ status: nextStatus, ...(reasonCode ? { reasonCode } : {}) });
    else void status(nextStatus, reasonCode);
  }
  async function shipment() {
    setBusy(true);
    try { await adminRequest(`/admin/orders/${order.id}/shipment`, "POST", {}); await onChanged("Đã tạo vận đơn GHN"); }
    catch (caught) { setError(caught); setBusy(false); }
  }
  async function printShipment() {
    const printWindow = window.open("", "_blank");
    if (!printWindow) { setError(new Error("Trình duyệt đã chặn cửa sổ in. Cho phép popup rồi thử lại.")); return; }
    printWindow.opener = null;
    printWindow.document.title = "Đang chuẩn bị vận đơn GHN";
    printWindow.document.body.textContent = "Đang chuẩn bị vận đơn...";
    setBusy(true);
    try {
      const result = await adminRequest<{ url:string }>(`/admin/orders/${order.id}/shipment/print`, "POST", {});
      printWindow.location.replace(result.url);
    } catch (caught) { printWindow.close(); setError(caught); }
    finally { setBusy(false); }
  }
  async function addNote() {
    if (!note.trim()) return;
    setBusy(true);
    try { await adminRequest(`/admin/orders/${order.id}/notes`, "POST", { content: note }); await onChanged("Đã thêm ghi chú nội bộ"); }
    catch (caught) { setError(caught); setBusy(false); }
  }
  return <><div className="admin-modal-backdrop"><section ref={dialogRef} tabIndex={-1} className="admin-order-modal" role="dialog" aria-modal="true" aria-labelledby="order-detail-title"><header className="admin-editor-head"><div><span className="admin-kicker">ORDER / {order.code}</span><h2 id="order-detail-title">Chi tiết đơn hàng</h2></div><button type="button" className="admin-icon-button" onClick={onClose} aria-label="Đóng"><X size={20}/></button></header><div className="admin-order-content"><Notice error={error}/><div className="admin-order-summary"><div><small>TỔNG ĐƠN HÀNG</small><strong>{formatVnd(order.totalVnd)}</strong></div><span className={`admin-status-pill status-pill-${String(order.orderStatus).toLowerCase()}`}><i/>{statusLabels[order.orderStatus] ?? order.orderStatus}</span></div><div className="admin-order-timeline"><h3>Lịch sử trạng thái</h3>{order.events?.length ? order.events.map((event:any) => <div key={event.id}><i/><span><strong>{event.toStatus ? statusLabels[event.toStatus] ?? event.toStatus : event.type}</strong><small>{event.fromStatus ? `${statusLabels[event.fromStatus] ?? event.fromStatus} → ` : ""}{event.actor} · {new Date(event.createdAt).toLocaleString("vi-VN")}</small></span></div>) : <small>Chưa có sự kiện trạng thái</small>}</div><div className="admin-order-customer"><h3>Khách hàng & giao nhận</h3><p><strong>{order.customerName}</strong><br/>{order.phone} · {order.email}<br/>{order.addressDetail}, {order.ward}, {order.district}, {order.province}</p><small>Thanh toán: {order.paymentMethod} · {statusLabels[order.paymentStatus] ?? order.paymentStatus}</small></div><div className="admin-order-items"><h3>Sản phẩm ({order.items?.length ?? 0})</h3>{order.items?.map((item:any)=><div key={item.id}><span>{item.productName}<small>{item.variantSku} · SL {item.quantity}</small></span><strong>{formatVnd(item.unitPriceVnd * item.quantity)}</strong></div>)}</div>{order.shipment&&<div className="admin-shipment-info"><Truck size={17}/><span>Vận đơn {order.shipment.trackingCode}<small>{order.shipment.provider} · {order.shipment.status}</small></span>{order.shipment.provider === "GHN" && <button type="button" className="admin-button admin-button-secondary" disabled={busy} onClick={() => void printShipment()}>In vận đơn</button>}</div>}{order.orderStatus === "PACKING" && !order.shipment && <ShipmentForm busy={busy} error={error} onSubmit={shipment}/>}<label className="admin-field">Ghi chú nội bộ<textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ghi chú chỉ hiển thị trong quản trị"/></label>{order.notes?.map((item:any)=><div key={item.id} className="admin-note-item">{item.content}<small>{item.actor} · {new Date(item.createdAt).toLocaleString("vi-VN")}</small></div>)}</div><footer className="admin-editor-footer admin-order-actions"><OrderStatusControl current={order.orderStatus} busy={busy} onSubmit={requestStatus}/><button type="button" className="admin-button admin-button-secondary" disabled={busy || !note.trim()} onClick={() => void addNote()}><Plus size={15}/>Thêm ghi chú</button></footer></section></div>{confirmStatus&&<ConfirmDialog title={confirmStatus.status==="CANCELLED"?"Hủy đơn hàng?":"Xác nhận hoàn hàng?"} description={confirmStatus.status==="CANCELLED"?`Đơn ${order.code} sẽ chuyển sang trạng thái đã hủy.`:`Đơn ${order.code} sẽ chuyển sang trạng thái hoàn hàng. Lý do: ${confirmStatus.reasonCode ?? "chưa nhập"}.`} confirmLabel={confirmStatus.status==="CANCELLED"?"Hủy đơn":"Xác nhận hoàn hàng"} onCancel={()=>setConfirmStatus(null)} onConfirm={()=>{const next=confirmStatus;setConfirmStatus(null);void status(next.status,next.reasonCode);}} busy={busy}/>}</>;
}
function Commerce({ toast }: { toast:(message:string)=>void }) {
  const [tab, setTab] = useState("categories");
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [modal, setModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const dialogRef = useDialogFocus<HTMLFormElement>();
  useEscape(() => { setModal(false); setDeleteTarget(null); }, modal || Boolean(deleteTarget));
  useModalBodyLock(modal || Boolean(deleteTarget));
  const labels: Record<string,string> = { categories: "Danh mục", brands: "Thương hiệu", coupons: "Mã giảm giá" };
  async function load() {
    setLoading(true); setError(undefined);
    try { const path = tab === "categories" ? "/admin/categories" : tab === "brands" ? "/admin/brands" : "/admin/coupons?page=1&limit=50"; const result = await adminRequest<any>(path); setRows(Array.isArray(result) ? result : result.data ?? []); }
    catch (caught) { setError(caught); } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [tab]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const type = String(form.get("type") ?? "PERCENT");
      const value = Number(form.get("value") ?? 0);
      const startsAt = String(form.get("startsAt") ?? "");
      const endsAt = String(form.get("endsAt") ?? "");
      if (tab === "coupons" && (value <= 0 || (type === "PERCENT" && value > 100) || new Date(endsAt) <= new Date(startsAt))) throw new Error("Kiểm tra giá trị và thời gian mã giảm giá.");
      const body = tab === "categories" ? { slug: String(form.get("slug")), name: String(form.get("name")), sortOrder: Number(form.get("sortOrder") || 0), isActive: true } : tab === "brands" ? { slug: String(form.get("slug")), name: String(form.get("name")) } : { code: String(form.get("code")), type, value, maxDiscountVnd: form.get("maxDiscountVnd") ? Number(form.get("maxDiscountVnd")) : null, minOrderVnd: Number(form.get("minOrderVnd") || 0), totalLimit: form.get("totalLimit") ? Number(form.get("totalLimit")) : null, perUserLimit: Number(form.get("perUserLimit") || 1), startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), isActive: true, newCustomerOnly: form.get("newCustomerOnly") === "on" };
      await adminRequest(`/admin/${tab}`, "POST", body); setModal(false); toast("Đã thêm dữ liệu"); void load();
    } catch (caught) { setError(caught); }
  }
  async function toggle(row:any) {
    const endpoint = tab === "categories" ? `/admin/categories/${row.id}` : tab === "brands" ? `/admin/brands/${row.id}` : `/admin/coupons/${row.id}`;
    try { if (tab === "brands") { setDeleteTarget(row); return; } await adminRequest(endpoint, "PATCH", { isActive: !row.isActive }); toast("Đã cập nhật"); void load(); }
    catch (caught) { setError(caught); }
  }
  async function removeBrand() {
    if (!deleteTarget) return;
    try { await adminRequest(`/admin/brands/${deleteTarget.id}`, "DELETE"); toast("Đã xóa thương hiệu"); setDeleteTarget(null); void load(); }
    catch (caught) { setError(caught); }
  }
  return <><div className="admin-toolbar-row"><div className="admin-tabs" role="tablist" aria-label="Nhóm thương mại">{Object.entries(labels).map(([id, label]) => <button type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)} key={id}>{label}</button>)}</div><button type="button" className="admin-button admin-button-primary" onClick={() => setModal(true)}><Plus size={15}/>Thêm {labels[tab].toLowerCase()}</button></div><Panel title={`${labels[tab]} · ${rows.length}`}><Notice error={error}/>{loading ? <Loading/> : rows.length ? <div className="admin-table-scroll"><table className="admin-table"><thead><tr><th>TÊN</th><th>SLUG / LOẠI</th><th>SẢN PHẨM / GIÁ TRỊ</th><th>TRẠNG THÁI</th><th/></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><strong>{row.name ?? row.code}</strong></td><td><span className="admin-mono">{row.slug ?? row.type}</span></td><td>{tab === "categories" ? `${row._count?.products ?? 0} sản phẩm` : tab === "brands" ? `${row._count?.products ?? 0} sản phẩm` : `${row.type === "PERCENT" ? `${row.value}%` : formatVnd(row.value)} · ${row._count?.redemptions ?? 0} lượt`}</td><td><span className={`admin-status-pill ${row.isActive ? "status-pill-active" : "status-pill-archived"}`}><i/>{row.isActive ? "Đang bật" : "Đã tắt"}</span></td><td><button type="button" className="admin-button admin-button-quiet" onClick={() => void toggle(row)}>{tab === "brands" ? "Xóa" : row.isActive ? "Tắt" : "Bật"}</button></td></tr>)}</tbody></table></div> : <Empty>Chưa có dữ liệu</Empty>}</Panel>{modal&&<div className="admin-modal-backdrop"><form ref={dialogRef} tabIndex={-1} className="admin-editor-modal admin-small-modal" role="dialog" aria-modal="true" onSubmit={submit}><header className="admin-editor-head"><h2>Tạo {labels[tab].toLowerCase()}</h2><button type="button" className="admin-icon-button" onClick={() => setModal(false)} aria-label="Đóng"><X size={18}/></button></header><div className="admin-editor-content"><Notice error={error}/><label className="admin-field">Tên / mã<input required name={tab === "coupons" ? "code" : "name"}/></label>{tab !== "coupons" ? <><label className="admin-field">Slug<input required name="slug" pattern="[a-z0-9]+(?:-[a-z0-9]+)*"/></label>{tab === "categories" && <label className="admin-field">Thứ tự<input name="sortOrder" type="number" defaultValue="0"/></label>}</> : <><label className="admin-field">Loại<select name="type"><option value="PERCENT">Phần trăm</option><option value="FIXED">Số tiền</option></select></label><label className="admin-field">Giá trị<input name="value" required type="number" min="1"/></label><label className="admin-field">Đơn tối thiểu<input name="minOrderVnd" type="number" min="0" defaultValue="0"/></label><label className="admin-field">Giảm tối đa<input name="maxDiscountVnd" type="number" min="0"/></label><label className="admin-field">Giới hạn lượt dùng<input name="totalLimit" type="number" min="1"/></label><label className="admin-field">Giới hạn mỗi khách<input name="perUserLimit" type="number" min="1" defaultValue="1"/></label><label className="admin-check-field"><input name="newCustomerOnly" type="checkbox"/>Chỉ khách hàng mới</label><label className="admin-field">Bắt đầu<input name="startsAt" type="datetime-local" required/></label><label className="admin-field">Kết thúc<input name="endsAt" type="datetime-local" required/></label></>}</div><footer className="admin-editor-footer"><button type="button" className="admin-button admin-button-secondary" onClick={() => setModal(false)}>Hủy</button><button className="admin-button admin-button-primary">Lưu</button></footer></form></div>}{deleteTarget&&<ConfirmDialog title="Xóa thương hiệu?" description={`Thương hiệu “${deleteTarget.name}” sẽ bị xóa khỏi danh mục quản trị.`} confirmLabel="Xóa thương hiệu" onCancel={() => setDeleteTarget(null)} onConfirm={() => void removeBrand()}/>}</>;
}
function SettingsPanel({ toast }: { toast:(message:string)=>void }) {
  const [rows, setRows] = useState<any[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState<unknown>(); const [key, setKey] = useState(""); const [value, setValue] = useState("{}"); const [jsonError, setJsonError] = useState("");
  async function load() { try { setRows(await adminRequest<any[]>("/admin/settings")); } catch (caught) { setError(caught); } finally { setLoading(false); } }
  useEffect(() => { void load(); }, []);
  async function save(event:FormEvent) { event.preventDefault(); try { const parsed = JSON.parse(value); setJsonError(""); await adminRequest(`/admin/settings/${encodeURIComponent(key)}`, "PUT", { value: parsed }); setKey(""); setValue("{}"); toast("Đã lưu cấu hình"); void load(); } catch (caught) { if (caught instanceof SyntaxError) setJsonError("Giá trị JSON chưa hợp lệ."); else setError(caught); } }
  return <><div className="admin-settings-info"><Settings size={18}/><span><strong>Cấu hình vận hành</strong><small>Giá trị được lưu dưới dạng JSON để backend dùng chung cho checkout và các dịch vụ.</small></span></div><div className="admin-two-col"><Panel title={`Cấu hình hiện tại · ${rows.length}`}><Notice error={error}/>{loading ? <Loading/> : rows.length ? <div className="admin-setting-list">{rows.map((row) => <div key={row.key}><span><strong>{row.key}</strong><small>{JSON.stringify(row.value)}</small></span><button type="button" className="admin-button admin-button-quiet" onClick={() => { setKey(row.key); setValue(JSON.stringify(row.value, null, 2)); setJsonError(""); }}>Sửa</button></div>)}</div> : <Empty>Chưa có cấu hình</Empty>}</Panel><Panel title={key ? "Cập nhật cấu hình" : "Thêm cấu hình"}><form className="admin-settings-form" onSubmit={save}><label className="admin-field">Khóa cấu hình<input value={key} onChange={(event) => setKey(event.target.value)} pattern="[a-z][a-z0-9_.-]*" required placeholder="checkout.shipping"/></label><label className="admin-field">Giá trị JSON<textarea rows={8} value={value} onChange={(event) => { setValue(event.target.value); setJsonError(""); }} required spellCheck={false} aria-invalid={Boolean(jsonError)}/></label>{jsonError&&<p className="admin-form-error" role="alert">{jsonError}</p>}<button className="admin-button admin-button-primary"><Check size={15}/>Lưu cấu hình</button></form></Panel></div></>;
}
function maskPhone(phone:string) { return phone.length > 4 ? `${phone.slice(0, 3)}••••${phone.slice(-2)}` : phone; }
function ChatPanel({ toast }: { toast:(message:string)=>void }) {
  const [tab, setTab] = useState("contacts"); const [page, setPage] = useState(1); const [rows, setRows] = useState<any[]>([]); const [meta, setMeta] = useState({ total: 0, totalPages: 1 }); const [usage, setUsage] = useState<any>(); const [loading, setLoading] = useState(true); const [error, setError] = useState<unknown>(); const [showPhones, setShowPhones] = useState(false); const [sessionDetail, setSessionDetail] = useState<any | null>(null); const [sessionLoading, setSessionLoading] = useState(false); const requestSequence = useRef(0);
  async function load() { const requestId = ++requestSequence.current; setLoading(true); setError(undefined); try { if (tab === "usage") setUsage(await adminRequest("/admin/chatbot/usage")); else { const path = tab === "contacts" ? `/admin/chatbot/contact-requests?page=${page}&limit=25` : `/admin/chatbot/sessions?page=${page}&limit=25`; const result = await adminRequest<any>(path); if (requestId !== requestSequence.current) return; setRows(result.data ?? []); setMeta(result.meta ?? { total: result.data?.length ?? 0, totalPages: 1 }); } } catch (caught) { if (requestId === requestSequence.current) setError(caught); } finally { if (requestId === requestSequence.current) setLoading(false); } }
  useEffect(() => { setPage(1); }, [tab]);
  useEffect(() => { void load(); }, [tab, page]);
  async function update(row:any, status:string) { try { await adminRequest(`/admin/chatbot/contact-requests/${row.id}`, "PATCH", { status }); toast("Đã cập nhật yêu cầu liên hệ"); void load(); } catch (caught) { setError(caught); } }
  async function openSession(row:any) { setSessionDetail({ ...row, messages: [] }); setSessionLoading(true); try { setSessionDetail(await adminRequest(`/admin/chatbot/sessions/${row.id}`)); } catch (caught) { setSessionDetail(null); setError(caught); } finally { setSessionLoading(false); } }
  return <><div className="admin-toolbar-row"><div className="admin-tabs" role="tablist" aria-label="Khu vực trợ lý AI">{[["contacts", "Yêu cầu tư vấn"], ["sessions", "Hội thoại"], ["usage", "Ngân sách AI"]].map(([id, label]) => <button type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)} key={id}>{label}</button>)}</div>{tab === "contacts" && <button type="button" className="admin-button admin-button-secondary" onClick={() => setShowPhones((shown) => !shown)}>{showPhones ? "Ẩn số điện thoại" : "Hiện số điện thoại"}</button>}</div><Panel title={tab === "contacts" ? "Yêu cầu gọi lại" : tab === "sessions" ? "Lịch sử hội thoại" : "Sử dụng AI"}><Notice error={error}/>{loading ? <Loading/> : tab === "usage" ? <Usage data={usage}/> : rows.length ? <div className="admin-table-scroll"><table className="admin-table"><thead><tr>{tab === "contacts" ? <><th>KHÁCH HÀNG</th><th>NHU CẦU</th><th>NGÀY GỬI</th><th>TRẠNG THÁI</th></> : <><th>PHIÊN</th><th>TIN NHẮN GẦN NHẤT</th><th>CẬP NHẬT</th><th>ĐÁNH GIÁ</th></>}</tr></thead><tbody>{rows.map((row) => tab === "contacts" ? <tr key={row.id}><td><strong>{row.name}</strong><small className="admin-cell-sub">{showPhones ? row.phone : maskPhone(row.phone)}</small></td><td>{row.note || "Tư vấn sản phẩm"}</td><td>{new Date(row.createdAt).toLocaleString("vi-VN")}</td><td><select className="admin-select" aria-label={`Trạng thái yêu cầu của ${row.name}`} value={row.status} onChange={(event) => void update(row, event.target.value)}><option value="NEW">Mới</option><option value="IN_PROGRESS">Đang xử lý</option><option value="RESOLVED">Đã giải quyết</option></select></td></tr> : <tr key={row.id} className="admin-click-row" tabIndex={0} onClick={() => void openSession(row)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void openSession(row); } }}><td className="admin-mono">{row.sessionId}</td><td>{row.messages?.[0]?.content ?? "Chưa có tin nhắn"}</td><td>{new Date(row.updatedAt).toLocaleString("vi-VN")}</td><td>{row.messages?.[0]?.feedback ?? "—"}</td></tr>)}</tbody></table></div> : <Empty>Chưa có dữ liệu</Empty>}{tab !== "usage" && <Pagination page={page} totalPages={meta.totalPages} onChange={setPage}/>}</Panel>{sessionDetail && <ChatSessionDialog session={sessionDetail} loading={sessionLoading} onClose={() => setSessionDetail(null)}/>}</>;
}
function ChatSessionDialog({ session, loading, onClose }: { session:any; loading:boolean; onClose:()=>void }) {
  const dialogRef = useDialogFocus<HTMLElement>();
  useEscape(onClose);
  useModalBodyLock(true);
  return <div className="admin-modal-backdrop"><section ref={dialogRef} tabIndex={-1} className="admin-order-modal admin-chat-session-modal" role="dialog" aria-modal="true" aria-labelledby="chat-session-title"><header className="admin-editor-head"><div><span className="admin-kicker">CHAT / {session.sessionId ?? session.id}</span><h2 id="chat-session-title">Chi tiết hội thoại</h2></div><button type="button" className="admin-icon-button" onClick={onClose} aria-label="Đóng"><X size={20}/></button></header><div className="admin-order-content">{loading ? <Loading/> : session.messages?.length ? <div className="admin-chat-session-messages">{session.messages.map((message:any) => <article key={message.id} className={`admin-chat-session-message ${message.role === "user" ? "user" : "assistant"}`}><div><strong>{message.role === "user" ? "Khách hàng" : "Trợ lý AI"}</strong><small>{new Date(message.createdAt).toLocaleString("vi-VN")}</small></div><p>{message.content}</p>{message.feedback && <span>Đánh giá: {message.feedback}</span>}</article>)}</div> : <Empty>Chưa có tin nhắn</Empty>}</div></section></div>;
}
function Usage({data}: {data:any}) {if(!data)return <Empty>Không có dữ liệu mức dùng</Empty>;return <div className="admin-kpi-grid admin-usage-grid">{[{label:"Token hôm nay",value:data.usage.today.tokens},{label:"Chi phí hôm nay",value:`$${(Number(data.usage.today.estCostMicroUsd)/1e6).toFixed(4)}`},{label:"Token tháng này",value:data.usage.month.tokens},{label:"Provider",value:data.provider}].map(x=><div className="admin-kpi" key={x.label}><span>{x.label}</span><strong>{x.value}</strong><small>{x.label.includes("hôm nay")?`Ngân sách: $${(Number(data.policy.dailyBudgetMicroUsd)/1e6).toFixed(2)}`:x.label.includes("tháng")?`Ngân sách: $${(Number(data.policy.monthlyBudgetMicroUsd)/1e6).toFixed(2)}`:`Chế độ demo: ${data.policy.demoMode?"Bật":"Tắt"}`}</small></div>)}</div>;}
function LightingPanel({ toast }: { toast:(message:string)=>void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [roomType, setRoom] = useState("");
  const [lumen, setLumen] = useState(300);
  const [notes, setNotes] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  async function load() { try { setRows(await adminRequest<any[]>("/admin/lighting-rules")); } catch (caught) { setError(caught); } finally { setLoading(false); } }
  useEffect(() => { void load(); }, []);
  async function save(event:FormEvent) {
    event.preventDefault();
    try { await adminRequest(`/admin/lighting-rules/${encodeURIComponent(roomType)}`, "PUT", { lumenPerM2: Number(lumen), notes: notes || null }); toast("Đã lưu định mức ánh sáng"); setRoom(""); setNotes(""); void load(); }
    catch (caught) { setError(caught); }
  }
  async function remove() {
    if (!deleteTarget) return;
    try { await adminRequest(`/admin/lighting-rules/${encodeURIComponent(deleteTarget)}`, "DELETE"); toast("Đã xóa định mức"); setDeleteTarget(null); void load(); }
    catch (caught) { setError(caught); }
  }
  return <><div className="admin-two-col"><Panel title={`Định mức hiện tại · ${rows.length}`}><Notice error={error}/>{loading ? <Loading/> : rows.length ? <div className="admin-setting-list">{rows.map((row) => <div key={row.roomType}><span><strong>{row.roomType}</strong><small>{row.lumenPerM2} lumen/m² · {row.notes || "Không có ghi chú"}</small></span><button type="button" className="admin-icon-button danger" aria-label={`Xóa định mức ${row.roomType}`} onClick={() => setDeleteTarget(row.roomType)}><X size={16}/></button></div>)}</div> : <Empty>Chưa có định mức</Empty>}</Panel><Panel title="Thêm hoặc cập nhật"><form className="admin-settings-form" onSubmit={save}><label className="admin-field">Loại phòng (slug)<input pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required value={roomType} onChange={(event) => setRoom(event.target.value)} placeholder="phong-khach"/></label><label className="admin-field">Định mức lumen/m²<input type="number" min="50" max="2000" required value={lumen} onChange={(event) => setLumen(Number(event.target.value))}/></label><label className="admin-field">Ghi chú<textarea rows={4} value={notes} onChange={(event) => setNotes(event.target.value)}/></label><button className="admin-button admin-button-primary"><Check size={15}/>Lưu định mức</button></form></Panel></div>{deleteTarget&&<ConfirmDialog title="Xóa định mức ánh sáng?" description={`Quy tắc “${deleteTarget}” sẽ không còn được dùng trong công cụ tính ánh sáng.`} confirmLabel="Xóa định mức" onCancel={() => setDeleteTarget(null)} onConfirm={() => void remove()}/>}</>;
}
