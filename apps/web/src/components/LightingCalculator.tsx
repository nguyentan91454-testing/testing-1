import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Lightbulb } from "lucide-react";
import { api } from "../lib/api";
import { formatVnd } from "../lib/format";
import { Link } from "react-router-dom";

const roomNames: Record<string, string> = {
  "nha-bep": "Nhà bếp",
  "ban-an": "Nhà bếp",
  "phong-khach": "Phòng khách",
  "phong-lam-viec": "Phòng làm việc",
  "phong-ngu": "Phòng ngủ",
  "phong-tam": "Phòng tắm",
};

export function LightingCalculator() {
  const [area, setArea] = useState("18");
  const [roomType, setRoomType] = useState("phong-khach");
  const [height, setHeight] = useState("2.8");
  const rooms = useQuery({ queryKey: ["lighting-room-types"], queryFn: api.lightingRoomTypes });
  const calculate = useMutation({ mutationFn: api.calculateLighting });
  const result = !calculate.isPending && calculate.variables?.roomType === roomType
    && calculate.variables.areaM2 === Number(area) && calculate.variables.ceilingHeightM === Number(height)
    ? calculate.data : undefined;

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    calculate.mutate({ areaM2: Number(area), roomType, ceilingHeightM: Number(height), clearanceHeightM: Math.min(2.1, Number(height) - 0.2) });
  }

  return (
    <div className="lighting-layout">
      <div className="lighting-copy"><span className="eyebrow"><Lightbulb size={15} /> CÔNG CỤ MIỄN PHÍ</span><h2>Đủ sáng, vừa vặn<br />với từng căn phòng.</h2><p>Nhập diện tích và chiều cao trần. Chúng tôi tính lượng sáng tham khảo rồi lọc những mẫu đèn phù hợp.</p><span className="lighting-footnote">Kết quả tham khảo dựa trên tiêu chuẩn chiếu sáng phổ biến.</span></div>
      <form className="lighting-form" onSubmit={submit}>
        <label>Không gian<select value={roomType} onChange={(event) => setRoomType(event.target.value)} disabled={rooms.isLoading || !rooms.data?.length}>{rooms.data?.filter((room) => room.roomType !== "quan-ca-phe").map((room) => <option value={room.roomType} key={room.roomType}>{roomNames[room.roomType] ?? room.roomType.replaceAll("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}</option>)}</select></label>
        <div className="field-row"><label>Diện tích <span>m²</span><input type="number" min="1" max="500" step="0.5" value={area} onChange={(event) => setArea(event.target.value)} required /></label><label>Chiều cao trần <span>m</span><input type="number" min="2.2" max="8" step="0.1" value={height} onChange={(event) => setHeight(event.target.value)} required /></label></div>
        <button className="button button-dark" type="submit" disabled={calculate.isPending || rooms.isLoading}>{calculate.isPending ? "Đang tính..." : "Tính ánh sáng"}<ArrowRight size={17} /></button>
        {result && <div className="lighting-result" aria-live="polite"><span>LƯỢNG SÁNG KHUYẾN NGHỊ</span><strong>{new Intl.NumberFormat("vi-VN").format(result.recommendedLumens)} <small>lm</small></strong><p>Khoảng phù hợp {new Intl.NumberFormat("vi-VN").format(result.acceptedLumens.min)}–{new Intl.NumberFormat("vi-VN").format(result.acceptedLumens.max)} lm</p></div>}
        {calculate.isError && <p className="inline-error">{calculate.error.message}</p>}
      </form>
      {result && <section className="lighting-recommendations" aria-labelledby="lighting-recommendations-title">
        <div className="lighting-recommendations-heading"><div><h3 id="lighting-recommendations-title">Đèn phù hợp với không gian</h3><p>Số lượng được tính theo lượng sáng khuyến nghị và tồn kho hiện tại.</p></div><Link to="/products">Xem tất cả sản phẩm <ArrowRight size={15}/></Link></div>
        {result.recommendations?.length ? <div className="lighting-recommendation-grid">{result.recommendations.map((product) => <Link className="lighting-recommendation" key={product.variantId} to={`/products/${product.slug}`} state={{ variantId: product.variantId }}>
          <div className="lighting-recommendation-image">{product.image ? <img src={product.image.url} alt={product.image.alt || product.name} loading="lazy"/> : <Lightbulb size={28} aria-hidden="true"/>}</div>
          <div className="lighting-recommendation-info"><strong>{product.name}</strong><span>Phiên bản {product.sku}</span><span>{new Intl.NumberFormat("vi-VN").format(product.lumens)} lm / đèn</span><b>{formatVnd(product.priceVnd)} / đèn</b><small>Gợi ý {product.quantity} đèn · {new Intl.NumberFormat("vi-VN").format(product.totalLumens)} lm</small></div>
        </Link>)}</div> : <p className="lighting-recommendations-empty">Chưa tìm thấy đèn có thông số và số lượng phù hợp. Hãy thử điều chỉnh diện tích hoặc xem thêm sản phẩm.</p>}
      </section>}
    </div>
  );
}
