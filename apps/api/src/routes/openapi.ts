const uuid = { type: "string", format: "uuid" };
const text = { type: "string" };
const money = { type: "integer", minimum: 0 };
const object = { type: "object" };
const data = (schema: object) => ({
  type: "object",
  required: ["success", "data"],
  properties: { success: { type: "boolean", enum: [true] }, data: schema },
});
const json = (schema: object) => ({ "application/json": { schema } });
const response = (description: string, schema?: object) => ({ description, ...(schema && { content: json(schema) }) });
const body = (schema: object, example?: object) => ({
  required: true,
  content: { "application/json": { schema, ...(example && { example }) } },
});
const param = (name: string, location: "path" | "query" | "header", schema: object, required = location === "path") => ({
  name, in: location, required, schema,
});
const admin = [{ adminSession: [] }];
const invalid = { $ref: "#/components/responses/ValidationError" };
const unauthenticated = { $ref: "#/components/responses/Unauthenticated" };
const notFound = { $ref: "#/components/responses/NotFound" };
const limited = response("Đã vượt giới hạn số yêu cầu hoặc số tin nhắn trong phiên.");

const contactProperties = {
  name: { ...text, minLength: 2, maxLength: 120 },
  phone: { ...text, description: "Số điện thoại Việt Nam. Có thể nhập dạng 0 hoặc +84." },
};
const orderCode = { ...text, minLength: 8, maxLength: 40 };
const chatProduct = {
  type: "object",
  required: ["id", "slug", "name", "priceVnd", "image", "variantId"],
  properties: {
    id: uuid,
    slug: text,
    name: text,
    priceVnd: money,
    image: { ...object, nullable: true, required: ["url", "alt"], properties: { url: text, alt: text } },
    variantId: { ...uuid, nullable: true },
  },
};
const chatPolicyProperties = {
  dailyBudgetMicroUsd: { type: "integer", minimum: 10000, maximum: 100000000 },
  monthlyBudgetMicroUsd: { type: "integer", minimum: 100000, maximum: 1000000000 },
  inputCostMicroUsdPerMillionTokens: { type: "integer", minimum: 0, maximum: 100000000 },
  outputCostMicroUsdPerMillionTokens: { type: "integer", minimum: 0, maximum: 100000000 },
  demoMode: { type: "boolean" },
};
const chatPolicy = { ...object, required: Object.keys(chatPolicyProperties), properties: chatPolicyProperties };
const usageTotals = { ...object, required: ["tokens", "estCostMicroUsd"], properties: { tokens: text, estCostMicroUsd: text } };

export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "Konyappi Shop API",
    version: "1.0.0",
    description: "API chính của cửa hàng và chatbot. Các thao tác thử gửi yêu cầu thật đến backend đang mở trang này.",
  },
  servers: [{ url: "/api/v1" }],
  tags: ["Chatbot", "Catalog", "Chiếu sáng", "Giỏ hàng", "Đơn hàng", "Quản trị", "Hệ thống"].map((name) => ({ name })),
  paths: {
    "/chat/messages": {
      post: {
        tags: ["Chatbot"],
        summary: "Gửi tin nhắn tư vấn",
        description: "Lịch sử được duy trì bằng cookie chat_session. HTTP 200 cho biết cửa hàng xử lý được tin nhắn. Kiểm tra data.limitedMode để nhận biết câu trả lời dự phòng. Phản hồi này không chứa mã lỗi của nhà cung cấp AI.",
        requestBody: body({
          ...object,
          required: ["message"],
          properties: {
            message: { ...text, minLength: 1, maxLength: 500 },
            orderVerification: {
              ...object, required: ["code", "phoneLast4"],
              properties: { code: orderCode, phoneLast4: { ...text, pattern: "^[0-9]{4}$" } },
            },
            contactDetails: { ...object, required: ["name", "phone"], properties: contactProperties },
          },
        }, { message: "Tìm nồi chiên không dầu dưới 2 triệu" }),
        responses: {
          "200": response("Đã xử lý tin nhắn.", data({
            ...object,
            required: ["messageId", "answer", "limitedMode", "latencyMs", "products"],
            properties: {
              messageId: uuid,
              answer: text,
              limitedMode: { type: "boolean", description: "True khi API trả câu trả lời dự phòng." },
              latencyMs: { type: "integer", minimum: 0 },
              products: { type: "array", items: chatProduct },
            },
          })),
          "400": invalid,
          "429": limited,
        },
      },
    },
    "/chat/session/reset": {
      post: {
        tags: ["Chatbot"], summary: "Bắt đầu phiên chat mới",
        responses: { "201": response("Đã tạo phiên và đặt cookie chat_session.", data({ ...object, properties: { sessionId: uuid } })), "429": limited },
      },
    },
    "/chat/messages/{messageId}/feedback": {
      patch: {
        tags: ["Chatbot"], summary: "Đánh giá câu trả lời trong phiên chat hiện tại",
        parameters: [param("messageId", "path", uuid)],
        requestBody: body({ ...object, required: ["feedback"], properties: { feedback: { type: "integer", enum: [-1, 1] } } }),
        responses: { "200": response("Đã lưu đánh giá."), "400": invalid, "404": notFound },
      },
    },
    "/chat/contact-requests": {
      post: {
        tags: ["Chatbot"], summary: "Gửi yêu cầu nhân viên gọi lại",
        requestBody: body({
          ...object, required: ["name", "phone", "message"],
          properties: { ...contactProperties, message: { ...text, minLength: 5, maxLength: 1000 } },
        }),
        responses: { "201": response("Đã ghi nhận yêu cầu."), "400": invalid, "429": limited },
      },
    },
    "/products": {
      get: {
        tags: ["Catalog"], summary: "Tìm và lọc sản phẩm",
        parameters: [
          param("q", "query", { ...text, maxLength: 120 }),
          ...["category", "space", "style", "socket"].map((name) => param(name, "query", { ...text, maxLength: 80 })),
          ...["minPrice", "maxPrice", "minLumens", "maxLumens"].map((name) => param(name, "query", money)),
          param("page", "query", { type: "integer", minimum: 1, default: 1 }),
          param("limit", "query", { type: "integer", minimum: 1, maximum: 50, default: 20 }),
          param("sort", "query", { ...text, enum: ["newest", "price_asc", "price_desc"], default: "newest" }),
        ],
        responses: { "200": response("Danh sách sản phẩm và thông tin phân trang."), "400": invalid },
      },
    },
    "/products/{slug}": {
      get: {
        tags: ["Catalog"], summary: "Xem chi tiết sản phẩm",
        parameters: [param("slug", "path", { ...text, maxLength: 160 })],
        responses: { "200": response("Chi tiết sản phẩm và biến thể."), "400": invalid, "404": notFound },
      },
    },
    "/categories": { get: { tags: ["Catalog"], summary: "Xem danh mục", responses: { "200": response("Danh mục đang hoạt động.") } } },
    "/spaces": { get: { tags: ["Catalog"], summary: "Xem không gian", responses: { "200": response("Danh sách không gian.") } } },
    "/styles": { get: { tags: ["Catalog"], summary: "Xem phong cách", responses: { "200": response("Danh sách phong cách.") } } },
    "/lighting/room-types": {
      get: { tags: ["Chiếu sáng"], summary: "Xem loại phòng và định mức sáng", responses: { "200": response("Định mức theo loại phòng.") } },
    },
    "/lighting/calculate": {
      post: {
        tags: ["Chiếu sáng"], summary: "Tính lượng sáng cần thiết",
        requestBody: body({
          ...object, required: ["areaM2", "roomType", "ceilingHeightM"],
          properties: {
            areaM2: { type: "number", minimum: 0, exclusiveMinimum: true, maximum: 500 },
            roomType: { ...text, maxLength: 80, pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
            ceilingHeightM: { type: "number", minimum: 2, maximum: 8 },
            clearanceHeightM: { type: "number", minimum: 1.8, maximum: 4, default: 2.1, description: "Phải thấp hơn chiều cao trần." },
            tolerancePercent: { type: "number", minimum: 0, maximum: 50, default: 20 },
          },
        }, { areaM2: 20, roomType: "phong-khach", ceilingHeightM: 2.8 }),
        responses: { "200": response("Kết quả tính ánh sáng."), "400": invalid, "404": notFound },
      },
    },
    "/cart": {
      get: { tags: ["Giỏ hàng"], summary: "Xem giỏ hàng hiện tại", responses: { "200": response("Giỏ hàng của phiên hiện tại.") } },
    },
    "/cart/items": {
      post: {
        tags: ["Giỏ hàng"], summary: "Thêm biến thể vào giỏ",
        requestBody: body({ ...object, required: ["variantId", "quantity"], properties: { variantId: uuid, quantity: { type: "integer", minimum: 1, maximum: 10 } } }),
        responses: { "201": response("Đã thêm vào giỏ."), "400": invalid, "404": notFound, "409": response("Biến thể không đủ hàng.") },
      },
    },
    "/orders/track/{orderCode}": {
      get: {
        tags: ["Đơn hàng"], summary: "Tra đơn bằng token từ lúc đặt hàng",
        parameters: [param("orderCode", "path", text), param("x-order-tracking-token", "header", text, true)],
        responses: { "200": response("Thông tin đơn hàng."), "400": invalid, "404": notFound },
      },
    },
    "/admin/auth/login": {
      post: {
        tags: ["Quản trị"], summary: "Đăng nhập quản trị",
        description: "Đăng nhập tại đây để trình duyệt lưu cookie admin_session cho những yêu cầu quản trị cùng host.",
        requestBody: body({
          ...object, required: ["email", "password"],
          properties: { email: { ...text, format: "email", maxLength: 254 }, password: { ...text, format: "password", minLength: 1, maxLength: 200 } },
        }),
        responses: { "200": response("Đăng nhập thành công và đặt cookie admin_session."), "400": invalid, "401": unauthenticated, "429": limited },
      },
    },
    "/admin/auth/me": {
      get: { tags: ["Quản trị"], summary: "Xem tài khoản quản trị hiện tại", security: admin, responses: { "200": response("Thông tin tài khoản."), "401": unauthenticated } },
    },
    "/admin/chatbot/usage": {
      get: {
        tags: ["Quản trị"], summary: "Xem provider và mức sử dụng chatbot",
        security: admin,
        responses: {
          "200": response("Provider, chính sách và lượng dùng chatbot.", data({
            ...object,
            properties: {
              provider: { ...text, enum: ["mock", "gemini", "openai", "groq"] },
              policy: chatPolicy,
              usage: { ...object, properties: { today: usageTotals, month: usageTotals } },
            },
          })),
          "401": unauthenticated,
        },
      },
    },
    "/admin/chatbot/settings": {
      put: {
        tags: ["Quản trị"], summary: "Cập nhật ngân sách chatbot",
        description: "Mức ngân sách tính bằng micro USD. Ngân sách ngày phải nhỏ hơn hoặc bằng ngân sách tháng.",
        security: admin,
        requestBody: body(chatPolicy),
        responses: { "200": response("Đã cập nhật chính sách."), "400": invalid, "401": unauthenticated },
      },
    },
    "/health/live": {
      get: { tags: ["Hệ thống"], summary: "Kiểm tra tiến trình API", responses: { "200": response("API đang chạy.", data({ ...object, properties: { status: { ...text, enum: ["ok"] } } })) } },
    },
    "/health/ready": {
      get: {
        tags: ["Hệ thống"], summary: "Kiểm tra kết nối cơ sở dữ liệu",
        responses: { "200": response("API kết nối được cơ sở dữ liệu.", data({ ...object, properties: { status: { ...text, enum: ["ready"] } } })), "500": response("Cơ sở dữ liệu chưa sẵn sàng.") },
      },
    },
  },
  components: {
    securitySchemes: { adminSession: { type: "apiKey", in: "cookie", name: "admin_session" } },
    schemas: {
      Error: {
        ...object, required: ["success", "message", "code"],
        properties: { success: { type: "boolean", enum: [false] }, message: text, code: text },
      },
    },
    responses: {
      ValidationError: response("Thông tin đầu vào không đáp ứng yêu cầu. Phản hồi có thông báo và danh sách lỗi theo trường.", { $ref: "#/components/schemas/Error" }),
      Unauthenticated: response("Cần đăng nhập hoặc thông tin xác thực không hợp lệ.", { $ref: "#/components/schemas/Error" }),
      NotFound: response("Không tìm thấy tài nguyên.", { $ref: "#/components/schemas/Error" }),
    },
  },
};
