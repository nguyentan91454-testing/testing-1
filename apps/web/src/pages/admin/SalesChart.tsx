import { useEffect, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatVnd } from "../../lib/format";

interface SalesDay {
  day: string;
  revenueVnd: number;
  orderCount: number;
}

const dayMilliseconds = 86_400_000;
const shortDate = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const compactNumber = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

function axisValue(amount: number) {
  if (amount >= 1_000_000_000) return compactNumber.format(amount / 1_000_000_000) + " tỷ";
  if (amount >= 1_000_000) return compactNumber.format(amount / 1_000_000) + " tr";
  if (amount >= 1_000) return compactNumber.format(amount / 1_000) + " nghìn";
  return compactNumber.format(amount);
}

export function SalesChart({ rows, from, to }: { rows: SalesDay[]; from: string; to: string }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const days = useMemo(() => {
    const start = Date.parse(from.slice(0, 10) + "T00:00:00.000Z");
    const end = Date.parse(to.slice(0, 10) + "T00:00:00.000Z");
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > 366 * dayMilliseconds) return [];
    const byDate = new Map(rows.map((row) => [row.day, row]));
    return Array.from({ length: Math.floor((end - start) / dayMilliseconds) + 1 }, (_, index) => {
      const day = new Date(start + index * dayMilliseconds).toISOString().slice(0, 10);
      return byDate.get(day) ?? { day, revenueVnd: 0, orderCount: 0 };
    });
  }, [rows, from, to]);

  useEffect(() => setActiveIndex(null), [days]);
  if (!days.length || !rows.length) return <div className="admin-chart-empty">Chưa có doanh thu trong khoảng thời gian này.</div>;

  const maximum = Math.max(...days.map((day) => Number(day.revenueVnd) || 0));
  const magnitude = maximum > 0 ? 10 ** Math.floor(Math.log10(maximum)) : 1;
  const normalized = maximum / magnitude;
  const ceiling = maximum > 0 ? (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 4 ? 4 : normalized <= 5 ? 5 : normalized <= 8 ? 8 : 10) * magnitude : 4;
  const x = (index: number) => days.length === 1 ? 50 : index * 100 / (days.length - 1);
  const y = (value: number) => 100 - Math.max(0, Number(value) || 0) / ceiling * 100;
  const points = days.map((day, index) => x(index) + "," + y(day.revenueVnd)).join(" ");
  const selected = activeIndex === null ? null : days[activeIndex];
  const labelIndices = [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])];

  function selectPointer(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    setActiveIndex(Math.round(position * (days.length - 1)));
  }

  function selectKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") setActiveIndex(0);
    else if (event.key === "End") setActiveIndex(days.length - 1);
    else setActiveIndex((current) => Math.max(0, Math.min(days.length - 1, (current ?? 0) + (event.key === "ArrowRight" ? 1 : -1))));
  }

  const dateOf = (day: string) => new Date(day + "T00:00:00Z");
  return (
    <div className="sales-chart">
      <div className="sales-chart-unit">Doanh thu (₫)</div>
      <div className="sales-chart-layout">
        <div className="sales-chart-values" aria-hidden="true">{[1, .75, .5, .25, 0].map((fraction) => <span key={fraction}>{axisValue(ceiling * fraction)}</span>)}</div>
        <div className="sales-chart-column">
          <div className="sales-chart-plot" role="slider" tabIndex={0} aria-label="Doanh thu theo ngày, dùng phím mũi tên để chọn ngày" aria-valuemin={1} aria-valuemax={days.length} aria-valuenow={(activeIndex ?? 0) + 1} aria-valuetext={selected ? longDate.format(dateOf(selected.day)) + ", " + formatVnd(selected.revenueVnd) : "Chọn ngày để xem doanh thu"} onKeyDown={selectKeyboard} onFocus={() => setActiveIndex((current) => current ?? 0)} onBlur={() => setActiveIndex(null)} onPointerMove={selectPointer} onPointerLeave={() => setActiveIndex(null)}>
            <div className="sales-chart-grid" aria-hidden="true">{[0, 1, 2, 3, 4].map((line) => <span key={line} />)}</div>
            <div className="sales-chart-data" aria-hidden="true">
            <svg className="sales-chart-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
              <defs><linearGradient id="sales-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#4d9c78" stopOpacity=".18"/><stop offset="1" stopColor="#4d9c78" stopOpacity="0"/></linearGradient></defs>
              {days.length > 1 && <polygon points={"0,100 " + points + " 100,100"} fill="url(#sales-chart-fill)" />}
              <polyline points={points} fill="none" stroke="#2c8060" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {days.length === 1 && !selected && <span className="sales-chart-point" style={{ left: "50%", top: y(days[0].revenueVnd) + "%" }} />}
            {selected && <><span className="sales-chart-cursor" style={{ left: x(activeIndex!) + "%" }} /><span className="sales-chart-point" style={{ left: x(activeIndex!) + "%", top: y(selected.revenueVnd) + "%" }} /><div className={"sales-chart-tooltip" + (x(activeIndex!) > 65 ? " is-left" : "")} style={{ left: x(activeIndex!) + "%" }}><span>{longDate.format(dateOf(selected.day))}</span><strong>{formatVnd(selected.revenueVnd)}</strong><small>{selected.orderCount} đơn hàng</small></div></>}
            </div>
          </div>
          <div className="sales-chart-dates" aria-hidden="true">{labelIndices.map((index) => <span key={index}>{shortDate.format(dateOf(days[index].day))}</span>)}</div>
        </div>
      </div>
    </div>
  );
}

