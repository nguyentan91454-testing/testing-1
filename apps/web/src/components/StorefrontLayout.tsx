import { CustomerAvatar } from "./CustomerAvatar";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ChevronDown, Compass, Heart, Lightbulb, LogOut, Menu, Mic, PackageSearch, Search, ShoppingBag, Square, UserRound, X } from "lucide-react";
import { api } from "../lib/api";
import { ChatWidget } from "./chat/ChatWidget";
import { ThemeToggle } from "./ThemeToggle";
import { FavoritesProvider } from "./FavoritesProvider";

export function StorefrontLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchRecording, setSearchRecording] = useState(false);
  const [searchTranscribing, setSearchTranscribing] = useState(false);
  const [searchVoiceMessage, setSearchVoiceMessage] = useState("");
  const searchRecorderRef = useRef<MediaRecorder | null>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const cartQuery = useQuery({ queryKey: ["cart"], queryFn: api.cart });
  const customer = useQuery({ queryKey: ["customer"], queryFn: api.customer, retry: false });
  const categories = useQuery({ queryKey: ["categories"], queryFn: api.categories });
  const logout = useMutation({ mutationFn: api.customerLogout, onSuccess: () => { setAccountMenuOpen(false); queryClient.setQueryData(["customer"], null); queryClient.resetQueries({ queryKey: ["cart"] }); } });
  const cartCount = cartQuery.data?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("auth") === "success") {
      queryClient.invalidateQueries({ queryKey: ["customer"] });
      params.delete("auth");
      navigate({ pathname: location.pathname, search: params.toString() ? `?${params}` : "" }, { replace: true });
    }
  }, [location.pathname, location.search, location.hash, navigate, queryClient]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => setAccountMenuOpen(false), [location.pathname]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (searchText.trim()) params.set("q", searchText.trim());
    navigate(`/products${params.size ? `?${params}` : ""}`);
    setMenuOpen(false);
  }

  async function toggleSearchRecording() {
    setSearchVoiceMessage("");
    if (searchRecording) {
      searchRecorderRef.current?.stop();
      setSearchRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setSearchVoiceMessage("Trình duyệt này chưa hỗ trợ ghi âm.");
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setSearchVoiceMessage("Hãy cấp quyền sử dụng micro cho trang trong cài đặt trình duyệt.");
      return;
    }

    const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    searchRecorderRef.current = recorder;
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    recorder.onerror = () => {
      stream.getTracks().forEach((track) => track.stop());
      setSearchRecording(false);
      setSearchVoiceMessage("Có lỗi khi ghi âm. Vui lòng thử lại.");
    };
    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      searchRecorderRef.current = null;
      const audio = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      if (!audio.size) {
        setSearchVoiceMessage("Bản ghi âm trống. Hãy nói gần micro rồi thử lại.");
        return;
      }
      const extension = audio.type.includes("mp4") ? "m4a" : audio.type.includes("ogg") ? "ogg" : "webm";
      setSearchTranscribing(true);
      try {
        const result = await api.transcribeChatAudio(new File([audio], "search." + extension, { type: audio.type }));
        setSearchText((current) => (current ? current.trimEnd() + " " : "") + result.text);
      } catch (error) {
        setSearchVoiceMessage(error instanceof Error ? error.message : "Không thể nhận dạng giọng nói. Vui lòng thử lại.");
      } finally {
        setSearchTranscribing(false);
      }
    };
    recorder.start();
    setSearchRecording(true);
  }

  return (
    <FavoritesProvider customerId={customer.data?.id} authPending={customer.isPending}>
      <header className="site-header">
        <div className="header-main wrap">
          <button className="icon-button mobile-menu-trigger" aria-label={menuOpen ? "Đóng menu" : "Mở menu"} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X /> : <Menu />}</button>
          <Link to="/" className="wordmark" aria-label="Konyappi Shop trang chủ"><span className="wordmark-mark">K</span><span>Konyappi Shop<small>LIGHTING & LIVING</small></span></Link>
          <form className="header-search" onSubmit={search} role="search">
            <Search size={18} aria-hidden="true" />
            <input value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Tìm đèn, không gian, phong cách..." aria-label="Tìm sản phẩm" />
            <button type="button" className={"search-voice-button" + (searchRecording ? " is-recording" : "")} onClick={toggleSearchRecording} disabled={searchTranscribing} aria-label={searchRecording ? "Dừng ghi âm tìm kiếm" : "Tìm kiếm bằng giọng nói"} aria-pressed={searchRecording} title={searchRecording ? "Dừng ghi âm" : searchTranscribing ? "Đang nhận dạng giọng nói" : "Tìm kiếm bằng giọng nói"}>{searchRecording ? <Square size={16} /> : <Mic size={17} />}</button>
            <button type="submit" className="search-submit" aria-label="Tìm kiếm"><ArrowRight size={17} /></button>
            {searchVoiceMessage && <span className="header-search-feedback" role="alert">{searchVoiceMessage}</span>}
            {searchRecording && <span className="header-search-feedback" role="status">Đang ghi âm. Nhấn micro để kết thúc.</span>}
            {searchTranscribing && <span className="header-search-feedback" role="status">Đang nhận dạng giọng nói…</span>}
          </form>
          <div className="header-actions">
            <Link className="header-text-link" to="/products">Khám phá</Link>
            {customer.data ? <div className="customer-account-menu-wrap" ref={accountMenuRef}><button className="customer-account-link" aria-haspopup="menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen((open) => !open)} title="Mở menu tài khoản"><CustomerAvatar customerId={customer.data.id} avatarUrl={customer.data.avatarUrl} size={16}/><span>{customer.data.name||"Tài khoản"}</span><ChevronDown size={13}/></button>{accountMenuOpen&&<div className="customer-account-menu" role="menu"><Link role="menuitem" to="/account" onClick={()=>setAccountMenuOpen(false)}><UserRound size={16}/><span>Thông tin cá nhân</span></Link><Link role="menuitem" to="/account/orders" onClick={()=>setAccountMenuOpen(false)}><ShoppingBag size={16}/><span>Đơn mua</span></Link><button role="menuitem" type="button" onClick={()=>logout.mutate()} disabled={logout.isPending}><LogOut size={16}/><span>{logout.isPending?"Đang đăng xuất…":"Đăng xuất"}</span></button></div>}</div> : <Link className="customer-account-link" to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} aria-label="Đăng nhập"><UserRound size={17}/><span>Đăng nhập</span></Link>}
            <NavLink className="favorites-header-link" to="/favorites" aria-label="Yêu thích / Favorites" title="Yêu thích / Favorites">
              <Heart size={22} aria-hidden="true" />
            </NavLink>
            <Link className="bag-link" to="/cart" aria-label={`Giỏ hàng, ${cartCount} sản phẩm`}><ShoppingBag size={21} /><span>Giỏ hàng</span><b>{cartQuery.isLoading ? "–" : cartCount}</b></Link>
            <ThemeToggle />
          </div>
        </div>
        <nav className={`main-nav ${menuOpen ? "is-open" : ""}`} aria-label="Điều hướng chính">
          <div className="wrap nav-inner">
            <NavLink to="/products" onClick={() => setMenuOpen(false)}>Tất cả sản phẩm</NavLink>
            {(categories.data ?? []).filter((category) => !category.parentId).map((category) => <NavLink key={category.id} to={"/products?category=" + category.slug} onClick={() => setMenuOpen(false)}>{category.name}</NavLink>)}
            <Link to="/#lighting" onClick={() => setMenuOpen(false)}>Tính ánh sáng <span className="nav-new">CÔNG CỤ</span></Link>
            <Link to="/#spaces" className="nav-right" onClick={() => setMenuOpen(false)}>Chọn theo không gian <ArrowRight size={14} /></Link>
          </div>
        </nav>
        <nav className="shortcut-nav wrap" aria-label="Lối tắt">
          <Link to="/products"><PackageSearch size={15} /> Sản phẩm</Link>
          <Link to="/#spaces"><Compass size={15} /> Chọn theo phòng</Link>
          <Link to="/#lighting"><Lightbulb size={15} /> Tính ánh sáng</Link>
          {customer.data ? <Link to="/account/orders"><PackageSearch size={15} /> Đơn mua</Link> : <Link to={`/login?next=${encodeURIComponent("/account/orders")}`}><PackageSearch size={15} /> Đơn mua</Link>}
        </nav>
      </header>
      <main><Outlet /></main>
      <footer className="site-footer">
        <div className="wrap footer-top">
          <div><Link to="/" className="wordmark footer-wordmark"><span className="wordmark-mark">K</span><span>Konyappi Shop<small>LIGHTING & LIVING</small></span></Link><p>Ánh sáng dịu dàng cho những điều thân thuộc.</p></div>
          <div className="footer-links"><div><strong>Khám phá</strong><Link to="/products">Tất cả sản phẩm</Link><Link to="/#spaces">Theo không gian</Link><Link to="/#lighting">Tính ánh sáng</Link>{customer.data ? <Link to="/account/orders">Đơn mua</Link> : <Link to={`/login?next=${encodeURIComponent("/account/orders")}`}>Đơn mua</Link>}<Link to="/orders/track">Tra cứu đơn không đăng nhập</Link></div><div><strong>Thông tin</strong><Link to="/chinh-sach-bao-hanh">Chính sách bảo hành</Link><Link to="/chinh-sach-van-chuyen-cod">Vận chuyển & COD</Link><Link to="/chinh-sach-quyen-rieng-tu">Quyền riêng tư</Link><span>Không nhận thanh toán thật</span></div></div>
        </div>
        <div className="wrap image-credit">Ảnh không gian minh họa từ <a href="https://unsplash.com/license" target="_blank" rel="noreferrer">Unsplash</a>.</div>
        <div className="wrap footer-bottom"><span>© 2026 Konyappi Shop</span><span>Designed for the way home feels.</span></div>
      </footer>
      <ChatWidget />
    </FavoritesProvider>
  );
}
