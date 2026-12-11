import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Check, Mic, MessageCircle, RotateCcw, Send, ShoppingBag, Square, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { formatVnd } from "../../lib/format";
import { useRecommendationImpression } from "../../hooks/useRecommendationImpression";

type ChatProduct = NonNullable<Awaited<ReturnType<typeof api.sendChatMessage>>["products"]>[number];

function ChatProductCard({ product, pending, added, onOpen, onAdd }: {
  product: ChatProduct; pending: boolean; added: boolean; onOpen: () => void; onAdd: (variantId: string) => void;
}) {
  const impression = useRecommendationImpression(product.recommendationEventId);
  const open = () => {
    if (product.recommendationEventId) void api.recommendationAction(product.recommendationEventId, "CLICK").catch(() => {});
    onOpen();
  };
  return <article className="chat-product-card" ref={impression}>
    {product.image ? <img src={product.image.url} alt={product.image.alt} /> : <div className="chat-product-placeholder"><ShoppingBag size={17} /></div>}
    <div>
      <Link to={"/products/" + product.slug} state={{ recommendationEventId: product.recommendationEventId }} onClick={open}>{product.name}</Link>
      {product.reason && <small>{product.reason}</small>}
      <strong>{formatVnd(product.priceVnd)}</strong>
      <div>
        <Link to={"/products/" + product.slug} state={{ recommendationEventId: product.recommendationEventId }} onClick={open}>Chi tiết</Link>
        <button disabled={!product.variantId || pending} onClick={() => product.variantId && onAdd(product.variantId)}>{added ? "Đã thêm" : "Thêm vào giỏ"}</button>
      </div>
    </div>
  </article>;
}
type Message = { role: "assistant" | "user"; text: string; id?: string; products?: ChatProduct[]; feedback?: number };
type AuxiliaryPanel = "contact" | "order" | null;

const suggestions = [
  "Tìm nồi chiên không dầu dưới 2 triệu",
  "So sánh máy lọc không khí cho phòng ngủ",
  "Gợi ý đồ trang trí phòng khách",
  "Phòng 20m² cần bao nhiêu lumen?",
];
const welcomeMessage = "Chào bạn, mình có thể giúp tìm sản phẩm, so sánh lựa chọn, tư vấn không gian, tra đơn hàng hoặc giải đáp chính sách cửa hàng.";

function formatChatInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /!\[([^\]]*)\]\([^\s)]*\)|\[([^\]]+)\]\(([^\s)]+)\)|\*\*(.+?)\*\*|__(.+?)__/g;
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index;
    parts.push(text.slice(lastIndex, index));
    if (match[2]) {
      const url = match[3];
      const safeUrl = /^(https?:\/\/|\/(?!\/)|#)/i.test(url);
      parts.push(safeUrl ? <a key={index} href={url} target={/^https?:/i.test(url) ? "_blank" : undefined} rel={/^https?:/i.test(url) ? "noopener noreferrer" : undefined}>{match[2]}</a> : match[2]);
    } else if (match[4] || match[5]) {
      parts.push(<strong key={index}>{match[4] || match[5]}</strong>);
    }
    lastIndex = index + match[0].length;
  }
  parts.push(text.slice(lastIndex));
  return parts;
}

function ChatAnswer({ text }: { text: string }) {
  return <div className="chat-bubble assistant chat-answer">{text.split(/\r?\n/).map((line, index) => {
    const heading = line.match(/^\s*#{1,6}\s+(.+)$/);
    const listItem = line.match(/^\s*(?:[-*+]\s+|\d+[.)]\s+)(.*)$/);
    const content = heading?.[1] ?? listItem?.[1] ?? line;
    if (/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(content)) return null;
    if (!content.trim()) return <div className="chat-answer-gap" key={index} />;
    return <div className={listItem ? "chat-answer-item" : undefined} key={index}>
      {listItem && <span aria-hidden="true">•</span>}
      <span>{heading ? <strong>{formatChatInline(content)}</strong> : formatChatInline(content)}</span>
    </div>;
  })}</div>;
}

export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [messages, setMessages] = useState<Message[]>([{ role: "assistant", text: welcomeMessage }]);
  const [auxiliaryPanel, setAuxiliaryPanel] = useState<AuxiliaryPanel>(null);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactNote, setContactNote] = useState("");
  const [contactError, setContactError] = useState("");
  const [orderCode, setOrderCode] = useState("");
  const [phoneLast4, setPhoneLast4] = useState("");
  const [addedVariant, setAddedVariant] = useState("");
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (input: { message: string; orderVerification?: { code: string; phoneLast4: string } }) => api.sendChatMessage(input),
    onSuccess: (result) => setMessages((current) => [...current, { role: "assistant", id: result.messageId, text: result.answer, products: result.products ?? [] }]),
    onError: (error) => setMessages((current) => [...current, { role: "assistant", text: error instanceof Error ? error.message : "Mình chưa kết nối được. Bạn thử lại nhé." }]),
  });
  const contactMutation = useMutation({ mutationFn: api.createContactRequest });
  const add = useMutation({
    mutationFn: ({ variantId, eventId }: { variantId: string; eventId: string | undefined }) => api.addCartItem(variantId, 1, eventId),
    onSuccess: (cart, { variantId }) => { queryClient.setQueryData(["cart"], cart); setAddedVariant(variantId); },
  });
  const feedback = useMutation({
    mutationFn: ({ messageId, value }: { messageId: string; value: 1 | -1 }) => api.chatFeedback(messageId, value),
    onSuccess: (result) => setMessages((current) => current.map((message) => message.id === result.messageId ? { ...message, feedback: result.feedback } : message)),
  });
  const reset = useMutation({
    mutationFn: api.resetChat,
    onSuccess: () => { setMessages([{ role: "assistant", text: welcomeMessage }]); setText(""); setAuxiliaryPanel(null); },
  });

  function ask(input: string, orderVerification?: { code: string; phoneLast4: string }) {
    const message = input.trim();
    if (!message || mutation.isPending) return;
    setMessages((current) => [...current, { role: "user", text: message }]);
    setText("");
    mutation.mutate({ message, ...(orderVerification ? { orderVerification } : {}) });
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask(text);
  }

  async function toggleRecording() {
    setVoiceError("");
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setVoiceError("Trình duyệt này chưa hỗ trợ ghi âm. Hãy thử phiên bản mới nhất của Chrome, Edge hoặc Safari.");
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setVoiceError("Không truy cập được micro. Hãy cấp quyền micro cho trang trong cài đặt trình duyệt.");
      return;
    }

    const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorderRef.current = recorder;
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    recorder.onerror = () => {
      stream.getTracks().forEach((track) => track.stop());
      setRecording(false);
      setVoiceError("Có lỗi khi ghi âm. Vui lòng thử lại.");
    };
    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      recorderRef.current = null;
      const audio = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      if (!audio.size) {
        setVoiceError("Bản ghi âm trống. Hãy nói gần micro rồi thử lại.");
        return;
      }
      const extension = audio.type.includes("mp4") ? "m4a" : audio.type.includes("ogg") ? "ogg" : "webm";
      setTranscribing(true);
      try {
        const result = await api.transcribeChatAudio(new File([audio], "recording." + extension, { type: audio.type }));
        setText((current) => (current ? current.trimEnd() + " " : "") + result.text);
      } catch (error) {
        setVoiceError(error instanceof Error ? error.message : "Không thể nhận dạng giọng nói. Vui lòng thử lại.");
      } finally {
        setTranscribing(false);
      }
    };
    recorder.start();
    setRecording(true);
  }

  function lookupOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = orderCode.trim();
    const lastFour = phoneLast4.replace(/\D/g, "");
    if (code.length < 8 || lastFour.length !== 4) return;
    setAuxiliaryPanel(null);
    ask("Tra cứu trạng thái đơn hàng của tôi.", { code, phoneLast4: lastFour });
  }

  function requestContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setContactError("");
    if (!/^0\d{9,10}$/.test(contactPhone.replace(/[\s()-]/g, ""))) {
      setContactError("Nhập số điện thoại Việt Nam hợp lệ.");
      return;
    }
    const message = "Tư vấn nhân viên gọi lại" + (contactNote.trim() ? ": " + contactNote.trim() : "");
    setMessages((current) => [...current, { role: "user", text: "Yêu cầu nhân viên gọi lại tư vấn." }]);
    contactMutation.mutate({ name: contactName, phone: contactPhone, message }, {
      onSuccess: () => {
        setMessages((current) => [...current, { role: "assistant", text: "Đã ghi nhận yêu cầu. Nhân viên sẽ liên hệ theo thông tin bạn để lại." }]);
        setAuxiliaryPanel(null);
        setContactNote("");
      },
      onError: (error) => setContactError(error instanceof Error ? error.message : "Không gửi được yêu cầu."),
    });
  }

  return <div className="chat-widget">
    {open && <section className="chat-panel" aria-label="Hỗ trợ mua sắm và đơn hàng">
      <header className="chat-header">
        <div className="chat-avatar">K</div>
        <div><strong>Konyappi Shop</strong><span>Tư vấn mua sắm & đơn hàng</span></div>
        <button className="chat-header-action" title="Bắt đầu hội thoại mới" aria-label="Bắt đầu hội thoại mới" disabled={reset.isPending} onClick={() => reset.mutate()}><RotateCcw size={15} /></button>
        <button className="icon-button" onClick={() => setOpen(false)} aria-label="Đóng tư vấn"><X size={19} /></button>
      </header>
      <div className="chat-messages">
        {messages.map((message, index) => <div className={"chat-message " + message.role} key={message.id ?? message.role + "-" + index}>
          {message.role === "assistant" ? <ChatAnswer text={message.text} /> : <p className="chat-bubble user">{message.text}</p>}
          {message.products?.length ? <div className="chat-product-list">{message.products.map((product) => (
            <ChatProductCard key={product.id} product={product} pending={add.isPending} added={product.variantId === addedVariant} onOpen={() => setOpen(false)}
              onAdd={(variantId) => add.mutate({ variantId, eventId: product.recommendationEventId })} />
          ))}</div> : null}
          {message.role === "assistant" && message.id && <div className="chat-feedback">
            <span>Phản hồi này hữu ích?</span>
            <button title="Hữu ích" aria-label="Hữu ích" disabled={feedback.isPending || message.feedback === 1} onClick={() => feedback.mutate({ messageId: message.id!, value: 1 })}><ThumbsUp size={13} /></button>
            <button title="Chưa hữu ích" aria-label="Chưa hữu ích" disabled={feedback.isPending || message.feedback === -1} onClick={() => feedback.mutate({ messageId: message.id!, value: -1 })}><ThumbsDown size={13} /></button>
            {message.feedback && <Check size={12} />}
          </div>}
        </div>)}
        {messages.length === 1 && !mutation.isPending && auxiliaryPanel === null && <div className="chat-suggestions">{suggestions.map((suggestion) => <button key={suggestion} onClick={() => ask(suggestion)}>{suggestion}</button>)}</div>}
        {mutation.isPending && <p className="chat-bubble assistant typing">Đang tìm hiểu...</p>}
      </div>
      {auxiliaryPanel === "contact" ? <form className="chat-contact-form" onSubmit={requestContact}>
        <div className="chat-contact-head"><strong>Để lại thông tin tư vấn</strong><button type="button" className="bare-button" onClick={() => setAuxiliaryPanel(null)} aria-label="Đóng"><X size={15} /></button></div>
        <input required minLength={2} maxLength={120} value={contactName} onChange={(event) => setContactName(event.target.value)} placeholder="Tên của bạn" />
        <input required type="tel" value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} placeholder="Số điện thoại" />
        <input maxLength={500} value={contactNote} onChange={(event) => setContactNote(event.target.value)} placeholder="Bạn cần tư vấn gì? (không bắt buộc)" />
        {contactError && <small className="inline-error">{contactError}</small>}
        <button className="chat-contact-submit" disabled={contactMutation.isPending}>{contactMutation.isPending ? "Đang gửi" : "Gửi yêu cầu"}<Send size={14} /></button>
      </form> : auxiliaryPanel === "order" ? <form className="chat-contact-form" onSubmit={lookupOrder}>
        <div className="chat-contact-head"><strong>Xác minh đơn hàng</strong><button type="button" className="bare-button" onClick={() => setAuxiliaryPanel(null)} aria-label="Đóng"><X size={15} /></button></div>
        <input required minLength={8} maxLength={40} value={orderCode} onChange={(event) => setOrderCode(event.target.value)} placeholder="Mã đơn hàng" autoComplete="off" />
        <input required inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} value={phoneLast4} onChange={(event) => setPhoneLast4(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="4 số cuối điện thoại" autoComplete="off" />
        <small className="chat-demo-note">Thông tin xác minh được gửi riêng, không đưa vào tin nhắn chat.</small>
        <button className="chat-contact-submit" disabled={mutation.isPending}>{mutation.isPending ? "Đang tra cứu" : "Tra cứu đơn"}<Send size={14} /></button>
      </form> : <>
        <div className="chat-quick-actions">
          <button className="chat-contact-trigger" onClick={() => setAuxiliaryPanel("order")}>Tra cứu đơn hàng</button>
          <button className="chat-contact-trigger" onClick={() => setAuxiliaryPanel("contact")}>Nhờ nhân viên gọi lại</button>
        </div>
        <form className="chat-form" onSubmit={send}>
          <input maxLength={500} value={text} onChange={(event) => setText(event.target.value)} placeholder="Bạn đang cần tìm gì?" aria-label="Tin nhắn tư vấn" />
          <button type="button" className={"chat-mic-button" + (recording ? " is-recording" : "")} aria-label={recording ? "Dừng ghi âm" : "Ghi âm tin nhắn"} aria-pressed={recording} title={recording ? "Dừng ghi âm" : "Ghi âm tin nhắn"} disabled={transcribing || mutation.isPending} onClick={toggleRecording}>{recording ? <Square size={16} /> : <Mic size={17} />}</button>
          <button aria-label="Gửi tin nhắn" disabled={!text.trim() || mutation.isPending}><ArrowUp size={19} /></button>
        </form>
        <small className={voiceError ? "chat-demo-note chat-voice-error" : "chat-demo-note"} role={voiceError ? "alert" : undefined}>{voiceError || (recording ? "Đang ghi âm. Nhấn nút micro để kết thúc." : transcribing ? "Đang nhận dạng giọng nói…" : "Giá, tồn kho và thông số được kiểm tra từ dữ liệu cửa hàng.")}</small>
      </>}
    </section>}
    <button className={"chat-launcher " + (open ? "is-open" : "")} onClick={() => setOpen(!open)} aria-label={open ? "Đóng tư vấn" : "Mở trợ lý mua sắm"}>
      {open ? <X /> : <><MessageCircle /><span>Tư vấn mua sắm</span></>}
    </button>
  </div>;
}
