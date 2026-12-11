import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal, X } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { categoryLabel } from "../lib/catalog-labels";
import { formatVnd } from "../lib/format";
import { ProductFeedState, ProductGrid, ProductSkeleton } from "../components/ProductGrid";
import { usePageMeta } from "../hooks/usePageMeta";

const numericFilters = {
  minPrice: ["Giá từ (₫)", "100000"],
  maxPrice: ["Giá đến (₫)", "100000"],
  maxPower: ["Công suất tối đa (W)", "1"],
  minCapacity: ["Dung tích từ (L)", "0.1"],
  minCoverage: ["Diện tích áp dụng từ (m²)", "1"],
  minLumens: ["Quang thông từ (lm)", "100"],
  maxLumens: ["Quang thông đến (lm)", "100"],
} as const;

export function ProductsPage() {
  usePageMeta("Danh mục sản phẩm", "Khám phá đồ gia dụng, đèn và đồ trang trí theo danh mục, không gian, phong cách và khoảng giá.");
  const [searchParams, setSearchParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterTrigger = useRef<HTMLButtonElement>(null);
  const resultsStart = useRef<HTMLDivElement>(null);
  const paramsKey = searchParams.toString();
  const products = useQuery({ queryKey: ["products", paramsKey], queryFn: () => api.catalog(new URLSearchParams(paramsKey)) });
  const categories = useQuery({ queryKey: ["categories"], queryFn: api.categories });
  const spaces = useQuery({ queryKey: ["spaces"], queryFn: api.spaces });
  const styles = useQuery({ queryKey: ["styles"], queryFn: api.styles });
  const q = searchParams.get("q");
  const category = categories.data?.find((item) => item.slug === searchParams.get("category"));
  const activeFilters = [
    ["category", category ? categoryLabel(category) : searchParams.get("category")],
    ["space", spaces.data?.find((item) => item.slug === searchParams.get("space"))?.name ?? searchParams.get("space")],
    ["style", styles.data?.find((item) => item.slug === searchParams.get("style"))?.name ?? searchParams.get("style")],
    ...Object.entries(numericFilters).map(([key, [label]]) => {
      const value = searchParams.get(key);
      return [key, value && (key.endsWith("Price") ? `${label.split(" (")[0]} ${formatVnd(Number(value))}` : `${label} ${value}`)];
    }),
    ["socket", searchParams.get("socket") && `Đui ${searchParams.get("socket")}`],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  const total = products.data?.meta?.total ?? products.data?.data.length;
  const page = products.data?.meta?.page ?? 1;
  const totalPages = products.data?.meta?.totalPages ?? 1;

  function update(key: string, value: string, replace = false) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setSearchParams(next, { replace, preventScrollReset: true });
  }

  function clearFilters() {
    const next = new URLSearchParams(searchParams);
    activeFilters.forEach(([key]) => next.delete(key));
    next.delete("page");
    setSearchParams(next, { preventScrollReset: true });
  }

  function closeFilters() {
    setFiltersOpen(false);
    filterTrigger.current?.focus();
  }

  useEffect(() => {
    if (!filtersOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeFilters();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [filtersOpen]);

  function changePage(nextPage: number) {
    update("page", String(nextPage));
    resultsStart.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }

  function numberFields(keys: (keyof typeof numericFilters)[]) {
    return <div className="shop-number-fields">{keys.map((key) => (
      <label key={key}>{numericFilters[key][0]}
        <input type="number" min="0" step={numericFilters[key][1]} inputMode="decimal" value={searchParams.get(key) ?? ""} onChange={(event) => update(key, event.target.value, true)} />
      </label>
    ))}</div>;
  }

  return (
    <div className="catalog-page shop-catalog wrap">
      <nav className="shop-breadcrumbs" aria-label="Đường dẫn"><Link to="/">Trang chủ</Link><ChevronRight size={14} aria-hidden="true" /><span aria-current="page">Sản phẩm</span></nav>
      <header className="shop-catalog-heading">
        <h1>{q ? `Kết quả cho “${q}”` : category ? categoryLabel(category) : "Tất cả sản phẩm"}</h1>
        {q && <button type="button" className="shop-filter-pill" onClick={() => update("q", "")}>Xóa từ khóa <X size={15} aria-hidden="true" /></button>}
      </header>
      <div className="shop-results-bar" ref={resultsStart}>
        <button type="button" ref={filterTrigger} className="shop-filter-trigger" aria-expanded={filtersOpen} aria-controls="shop-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
          {filtersOpen ? <X size={17} aria-hidden="true" /> : <SlidersHorizontal size={17} aria-hidden="true" />}
          {filtersOpen ? "Đóng lọc" : "Bộ lọc"} {activeFilters.length > 0 && <span>{activeFilters.length}</span>}
        </button>
        <span className="shop-results-count" role="status">{total === undefined ? (products.isPending ? "Đang tải…" : "Sản phẩm") : `${total} sản phẩm`}</span>
        <label className="shop-sort"><span>Sắp xếp</span><select value={searchParams.get("sort") ?? "newest"} onChange={(event) => update("sort", event.target.value)}>
          <option value="newest">Mới nhất</option><option value="price_asc">Giá thấp đến cao</option><option value="price_desc">Giá cao đến thấp</option>
        </select></label>
      </div>
      {activeFilters.length > 0 && <div className="shop-filter-pills" aria-label="Bộ lọc đang áp dụng">
        {activeFilters.map(([key, label]) => <button key={key} type="button" className="shop-filter-pill" onClick={() => update(key, "")} aria-label={`Bỏ lọc ${label}`}>{label}<X size={15} aria-hidden="true" /></button>)}
        <button type="button" className="bare-button" onClick={clearFilters}>Xóa bộ lọc</button>
      </div>}

      <div className="shop-catalog-layout">
        <aside className={`shop-filters${filtersOpen ? " is-open" : ""}`} id="shop-filters" aria-label="Lọc sản phẩm">
          <div className="shop-filter-heading"><SlidersHorizontal size={17} aria-hidden="true" /><strong>Bộ lọc</strong></div>
          {([
            ["category", "Danh mục", categories],
            ["space", "Không gian", spaces],
            ["style", "Phong cách", styles],
          ] as const).map(([key, title, query]) => (
            <FilterGroup key={key} title={title} initiallyOpen={key === "category" || searchParams.has(key)}>
              {query.isPending && <p className="shop-filter-status">Đang tải…</p>}
              {query.isError && <button type="button" className="bare-button" onClick={() => void query.refetch()}>Tải lại</button>}
              {query.data?.map((item) => {
                const selected = searchParams.get(key) === item.slug;
                return (
                  <button key={item.id} type="button" className="shop-filter-option" aria-pressed={selected} onClick={() => update(key, selected ? "" : item.slug)}>
                    {key === "category" ? categoryLabel(item) : item.name}
                    {selected && <Check size={16} aria-hidden="true" />}
                  </button>
                );
              })}
            </FilterGroup>
          ))}
          <FilterGroup title="Khoảng giá" initiallyOpen={searchParams.has("minPrice") || searchParams.has("maxPrice")}>{numberFields(["minPrice", "maxPrice"])}</FilterGroup>
          <FilterGroup title="Thông số gia dụng" initiallyOpen={["maxPower", "minCapacity", "minCoverage"].some((key) => searchParams.has(key))}>
            {numberFields(["maxPower", "minCapacity", "minCoverage"])}
          </FilterGroup>
          <FilterGroup title="Thông số đèn" initiallyOpen={["minLumens", "maxLumens", "socket"].some((key) => searchParams.has(key))}>
            {numberFields(["minLumens", "maxLumens"])}
            <label className="shop-socket">Loại đui<select value={searchParams.get("socket") ?? ""} onChange={(event) => update("socket", event.target.value)}>
              <option value="">Tất cả loại đui</option><option>E27</option><option>E14</option><option>GU10</option>
            </select></label>
          </FilterGroup>
          <button type="button" className="button shop-primary shop-filter-done" onClick={closeFilters}>Xem kết quả</button>
        </aside>

        <section className="catalog-results" aria-label="Kết quả sản phẩm" aria-busy={products.isPending || undefined}>
          {products.isPending ? <ProductSkeleton /> : products.isError ? (
            <ProductFeedState title="Chưa tải được sản phẩm" onRetry={() => void products.refetch()} />
          ) : !products.data?.data.length ? (
            <ProductFeedState
              title="Chưa tìm thấy sản phẩm phù hợp"
              description="Thử một từ khóa khác hoặc mở rộng bộ lọc."
              action={activeFilters.length > 0 ? <button type="button" className="button shop-primary" onClick={clearFilters}>Xóa bộ lọc</button> : <Link className="button shop-primary" to="/products">Xem tất cả sản phẩm</Link>}
            />
          ) : (
            <>
              <ProductGrid products={products.data.data} />
              {totalPages > 1 && <nav className="catalog-pagination" aria-label="Phân trang">
                <button type="button" disabled={page <= 1} onClick={() => changePage(page - 1)}><ChevronLeft size={16} aria-hidden="true" /> Trước</button>
                <span>Trang {page} / {totalPages}</span>
                <button type="button" disabled={page >= totalPages} onClick={() => changePage(page + 1)}>Tiếp <ChevronRight size={16} aria-hidden="true" /></button>
              </nav>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function FilterGroup({ title, initiallyOpen, children }: { title: string; initiallyOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen ?? false);
  return (
    <details className="shop-filter-group" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{title}<ChevronDown size={16} aria-hidden="true" /></summary>
      <div className="shop-filter-options">{children}</div>
    </details>
  );
}
