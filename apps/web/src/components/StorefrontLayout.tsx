import { CustomerAvatar } from "./CustomerAvatar";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Compass, Heart, Home, Lightbulb, LogOut, Menu, Mic, PackageSearch, Search, ShoppingBag, Square, Tag, UserRound, X } from "lucide-react";
import { api } from "../lib/api";
import { categoryLabel } from "../lib/catalog-labels";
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
  const headerRef = useRef<HTMLElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const categoryNavRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const cartQuery = useQuery({ queryKey: ["cart"], queryFn: api.cart });
  const customer = useQuery({ queryKey: ["customer"], queryFn: api.customer, retry: false });
  const categories = useQuery({ queryKey: ["categories"], queryFn: api.categories });
  const logout = useMutation({ mutationFn: api.customerLogout, onSuccess: () => { setAccountMenuOpen(false); queryClient.setQueryData(["customer"], null); queryClient.resetQueries({ queryKey: ["cart"] }); } });
  const cartCount = cartQuery.data?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
  const onCatalog = location.pathname === "/products";
  const catalogParams = new URLSearchParams(location.search);
  const category = onCatalog ? catalogParams.get("category") : null;
  const searchQuery = onCatalog ? catalogParams.get("q") ?? "" : "";
  const allCategoriesSelected = onCatalog && !category && !searchQuery && !catalogParams.has("space") && !catalogParams.has("style");
  const categoryItems = categories.data ?? [];
  const featuredCategories = [
    ...categoryItems.filter((item) => !item.parentId),
    ...categoryItems.filter((item) => item.parentId && ["den-ban", "den-tha", "den-op-tran"].includes(item.slug)),
  ];
  const ordersHref = customer.data ? "/account/orders" : "/login?next=%2Faccount%2Forders";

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
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
        accountButtonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    setAccountMenuOpen(false);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => setSearchText(searchQuery), [location.pathname, searchQuery]);

  useEffect(() => {
    const nav = categoryNavRef.current;
    const selected = nav?.querySelector<HTMLAnchorElement>("[aria-current]");
    if (!nav || !selected) return;
    const navBounds = nav.getBoundingClientRect();
    const itemBounds = selected.getBoundingClientRect();
    if (itemBounds.left < navBounds.left || itemBounds.right > navBounds.right) {
      nav.scrollTo({ left: nav.scrollLeft + itemBounds.left - navBounds.left - 16, behavior: "instant" });
    }
  }, [category, allCategoriesSelected, categories.data]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!sidebarRef.current?.contains(event.target as Node) && !headerRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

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
      <a className="store-skip" href="#store-content">Đến nội dung chính</a>
      <header className="site-header" ref={headerRef}>
        <div className="header-main wrap">
          <button type="button" ref={menuButtonRef} className="store-menu-trigger" aria-label={menuOpen ? "Đóng menu" : "Mở menu"} aria-expanded={menuOpen} aria-controls="store-menu" onClick={() => { setMenuOpen(!menuOpen); setAccountMenuOpen(false); }}>{menuOpen ? <X size={21} /> : <Menu size={21} />}</button>
          <Link to="/" className="wordmark" aria-label="Konyappi Shop, trang chủ"><span className="wordmark-mark" aria-hidden="true">K</span><span className="store-brand-name">Konyappi</span></Link>
          <form className="header-search" onSubmit={search} role="search" aria-label="Tìm kiếm sản phẩm">
            <label className="shop-search-label" htmlFor="store-search">Tìm kiếm</label>
            <input id="store-search" type="search" maxLength={120} value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Tìm đèn bàn, máy hút bụi..." />
            <button type="button" className={"search-voice-button" + (searchRecording ? " is-recording" : "")} onClick={toggleSearchRecording} disabled={searchTranscribing} aria-label={searchRecording ? "Dừng ghi âm tìm kiếm" : "Tìm kiếm bằng giọng nói"} aria-pressed={searchRecording} title={searchRecording ? "Dừng ghi âm" : searchTranscribing ? "Đang nhận dạng giọng nói" : "Tìm kiếm bằng giọng nói"}>{searchRecording ? <Square size={16} /> : <Mic size={17} />}</button>
            <button type="submit" className="search-submit" aria-label="Tìm kiếm"><Search size={19} aria-hidden="true" /></button>
            {searchVoiceMessage && <span className="header-search-feedback" role="alert">{searchVoiceMessage}</span>}
            {searchRecording && <span className="header-search-feedback" role="status">Đang ghi âm. Nhấn micro để kết thúc.</span>}
            {searchTranscribing && <span className="header-search-feedback" role="status">Đang nhận dạng giọng nói…</span>}
          </form>
          <div className="header-actions">
            <ThemeToggle />
            <NavLink className="favorites-header-link" to="/favorites" aria-label="Yêu thích" title="Yêu thích"><Heart size={21} aria-hidden="true" /></NavLink>
            <NavLink className="bag-link" to="/cart" aria-label={`Giỏ hàng, ${cartCount} sản phẩm`} title="Giỏ hàng"><ShoppingBag size={21} aria-hidden="true" />{cartCount > 0 && <b aria-hidden="true">{cartCount > 99 ? "99+" : cartCount}</b>}</NavLink>
            {customer.data ? (
              <div className="customer-account-menu-wrap" ref={accountMenuRef}>
                <button type="button" ref={accountButtonRef} className="customer-account-link" aria-label={`Tài khoản ${customer.data.name}`} aria-expanded={accountMenuOpen} aria-controls="store-account" onClick={() => setAccountMenuOpen(!accountMenuOpen)} title="Tài khoản">
                  <CustomerAvatar customerId={customer.data.id} avatarUrl={customer.data.avatarUrl} size={24} />
                </button>
                <div className="customer-account-menu" id="store-account" hidden={!accountMenuOpen}>
                  <Link to="/account" onClick={() => setAccountMenuOpen(false)}><UserRound size={16} /> Thông tin cá nhân</Link>
                  <Link to="/account/orders" onClick={() => setAccountMenuOpen(false)}><ShoppingBag size={16} /> Đơn mua</Link>
                  <button type="button" onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut size={16} />{logout.isPending ? "Đang đăng xuất…" : "Đăng xuất"}</button>
                </div>
              </div>
            ) : <Link className="customer-account-link" to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} aria-label="Đăng nhập" title="Đăng nhập"><UserRound size={21} aria-hidden="true" /></Link>}
          </div>
        </div>
        <nav className="store-nav wrap" ref={categoryNavRef} aria-label="Danh mục và lối tắt">
          <Link to="/products" aria-current={allCategoriesSelected ? "page" : undefined}>Tất cả sản phẩm</Link>
          {featuredCategories.map((item) => <Link key={item.id} to={`/products?category=${item.slug}`} aria-current={category === item.slug ? "page" : undefined}>{categoryLabel(item)}</Link>)}
          <Link className="store-nav-utility" to="/#spaces"><Compass size={16} aria-hidden="true" /> Theo phòng</Link>
          <Link to="/#lighting"><Lightbulb size={16} aria-hidden="true" /> Tư vấn ánh sáng</Link>
          <Link to={ordersHref}><PackageSearch size={16} aria-hidden="true" /> Đơn mua</Link>
        </nav>
      </header>
      <aside ref={sidebarRef} className={`store-sidebar ${menuOpen ? "is-open" : ""}`} id="store-menu" aria-label="Menu cửa hàng">
        <div className="store-sidebar-scroll">
          <div className="store-sidebar-section">
            <span className="store-sidebar-heading">Khám phá</span>
            <Link className={location.pathname === "/" ? "store-sidebar-link is-active" : "store-sidebar-link"} to="/" title="Trang chủ"><Home size={20} /><span>Trang chủ</span></Link>
            <Link className={location.pathname === "/products" && !category ? "store-sidebar-link is-active" : "store-sidebar-link"} to="/products" title="Tất cả sản phẩm"><PackageSearch size={20} /><span>Tất cả sản phẩm</span></Link>
            <Link className={location.pathname === "/favorites" ? "store-sidebar-link is-active" : "store-sidebar-link"} to="/favorites" title="Yêu thích"><Heart size={20} /><span>Yêu thích</span></Link>
            <Link className={location.pathname === "/cart" ? "store-sidebar-link is-active" : "store-sidebar-link"} to="/cart" title="Giỏ hàng"><ShoppingBag size={20} /><span>Giỏ hàng</span>{cartCount > 0 && <b>{cartCount > 99 ? "99+" : cartCount}</b>}</Link>
          </div>
          <div className="store-sidebar-section">
            <span className="store-sidebar-heading">Danh mục</span>
            {featuredCategories.map((item) => <Link key={item.id} className={category === item.slug ? "store-sidebar-link is-active" : "store-sidebar-link"} to={`/products?category=${item.slug}`} title={categoryLabel(item)}><Tag size={19} /><span>{categoryLabel(item)}</span></Link>)}
          </div>
          <div className="store-sidebar-section">
            <span className="store-sidebar-heading">Của bạn</span>
            <Link className="store-sidebar-link" to="/#spaces" title="Theo không gian"><Compass size={20} /><span>Theo không gian</span></Link>
            <Link className="store-sidebar-link" to="/#lighting" title="Tư vấn ánh sáng"><Lightbulb size={20} /><span>Tư vấn ánh sáng</span></Link>
            <Link className="store-sidebar-link" to={ordersHref} title="Đơn mua"><PackageSearch size={20} /><span>Đơn mua</span></Link>
            <Link className="store-sidebar-link" to={customer.data ? "/account" : `/login?next=${encodeURIComponent(location.pathname + location.search)}`} title={customer.data ? "Tài khoản" : "Đăng nhập"}><UserRound size={20} /><span>{customer.data ? "Tài khoản" : "Đăng nhập"}</span></Link>
          </div>
        </div>
      </aside>
      {menuOpen && <button type="button" className="store-sidebar-scrim" aria-label="Đóng menu" onClick={() => setMenuOpen(false)} />}
      <main id="store-content" tabIndex={-1}><Outlet /></main>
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
