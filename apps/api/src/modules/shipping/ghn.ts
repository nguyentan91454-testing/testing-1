import { z } from "zod";
import { env } from "../../config/env.js";
import { HttpError } from "../../http/errors.js";

const stagingOrigin = "https://dev-online-gateway.ghn.vn";
const stagingApi = stagingOrigin + "/shiip/public-api";

type GhnAddressEntry = {
  _id: number;
  name: string;
  extension_names?: string[];
  status?: number;
};

export type GhnShipmentInput = {
  code: string;
  customerName: string;
  phone: string;
  province: string;
  district: string;
  ward: string;
  addressDetail: string;
  shippingFeeCustomerVnd: number;
  shippingFeeGrossVnd: number;
  codAmountVnd: number;
  items: Array<{
    productName: string;
    sku: string;
    quantity: number;
    unitPriceVnd: number;
    variant: {
      weightG: number | null;
      packLengthMm: number | null;
      packWidthMm: number | null;
      packHeightMm: number | null;
    };
  }>;
};

type GhnConfig = {
  nodeEnv: "development" | "test" | "production";
  token: string;
  shopId: string;
  requiredNote: "KHONGCHOXEMHANG" | "CHOXEMHANGKHONGTHU" | "CHOTHUHANG";
  fetchImpl?: typeof fetch;
};

const defaultConfig: GhnConfig = {
  nodeEnv: env.NODE_ENV,
  token: env.GHN_TOKEN,
  shopId: env.GHN_SHOP_ID,
  requiredNote: env.GHN_REQUIRED_NOTE,
};

const ghnEnvelopeSchema = z.object({
  code: z.number().optional(),
  message: z.string().optional(),
  data: z.unknown().optional(),
});

function messageFromPayload(payload: unknown) {
  const parsed = ghnEnvelopeSchema.safeParse(payload);
  return parsed.success && parsed.data.message ? parsed.data.message.slice(0, 240) : "Phản hồi không hợp lệ";
}

async function requestGhn<T>(path: string, config: GhnConfig, body?: unknown): Promise<T> {
  if (config.nodeEnv === "production") throw new HttpError(503, "GHN staging chỉ dùng trong môi trường thử nghiệm.", "GHN_STAGING_DISABLED");
  if (!config.token || !config.shopId) throw new HttpError(503, "Thêm GHN_TOKEN và GHN_SHOP_ID vào file .env rồi khởi động lại API.", "GHN_NOT_CONFIGURED");
  const fetchImpl = config.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(stagingApi + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Token: config.token,
        ShopId: config.shopId,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, "Không kết nối được GHN staging. Kiểm tra mạng hoặc thử lại.", "GHN_UPSTREAM_UNAVAILABLE");
  }

  const payload: unknown = await response.json().catch(() => null);
  const parsed = ghnEnvelopeSchema.safeParse(payload);
  if (!response.ok || !parsed.success || parsed.data.code !== 200 || parsed.data.data == null) {
    const upstreamCode = parsed.success ? parsed.data.code ?? response.status : response.status;
    const clientError = (response.status >= 400 && response.status < 500) || (upstreamCode >= 400 && upstreamCode < 500);
    const status = clientError ? 422 : 502;
    throw new HttpError(status, "GHN staging (" + upstreamCode + "): " + messageFromPayload(payload), clientError ? "GHN_REQUEST_REJECTED" : "GHN_UPSTREAM_ERROR");
  }
  return parsed.data.data as T;
}

function normalizeName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLocaleLowerCase("vi").replace(/^(thanh pho|tp|tinh)\s+/, "").replace(/[^a-z0-9]+/g, " ").trim();
}

function findAddressEntry(value: string, entries: GhnAddressEntry[], label: string) {
  const normalizedValue = normalizeName(value);
  const matches = entries.filter((entry) => [entry.name, ...(entry.extension_names ?? [])].some((candidate) => normalizeName(candidate) === normalizedValue));
  if (matches.length !== 1) {
    throw new HttpError(422, matches.length === 0 ? "Không ánh xạ được " + label + " sang danh mục GHN." : label + " khớp nhiều địa chỉ GHN.", "GHN_ADDRESS_NOT_MAPPED");
  }
  return matches[0]!;
}

async function getNewAddressNames(input: GhnShipmentInput, config: GhnConfig) {
  const provinces = await requestGhn<GhnAddressEntry[]>("/v3/master-data/province/all?offset=0&limit=200", config);
  const province = findAddressEntry(input.province, provinces.filter((entry) => entry.status === undefined || entry.status === 1), "tỉnh/thành");
  const wards = await requestGhn<GhnAddressEntry[]>("/v3/master-data/ward/all-by-province-id?province_id=" + province._id + "&offset=0&limit=200", config);
  const ward = findAddressEntry(input.ward, wards.filter((entry) => entry.status === undefined || entry.status === 1), "phường/xã");
  return { province: province.name, ward: ward.name };
}

function packageMeasurements(input: GhnShipmentInput) {
  if (input.items.length === 0) throw new HttpError(422, "Đơn hàng chưa có sản phẩm để gửi GHN.", "GHN_ORDER_ITEMS_REQUIRED");
  let weight = 0;
  for (const item of input.items) {
    if (item.variant.weightG === null || !Number.isSafeInteger(item.variant.weightG) || item.variant.weightG <= 0) {
      throw new HttpError(422, "Chưa cấu hình khối lượng cho sản phẩm " + item.productName + ".", "GHN_ITEM_WEIGHT_REQUIRED");
    }
    weight += item.variant.weightG * item.quantity;
  }
  if (!Number.isSafeInteger(weight) || weight <= 0 || weight > 50_000) throw new HttpError(422, "Khối lượng gói hàng phải từ 1 đến 50.000 gram.", "GHN_WEIGHT_OUT_OF_RANGE");
  const dimensionInCm = (key: "packLengthMm" | "packWidthMm" | "packHeightMm", label: string) => {
    const millimeters = Math.max(...input.items.map((item) => item.variant[key] ?? 0));
    const centimeters = Math.ceil(millimeters / 10);
    if (millimeters <= 0 || centimeters > 200) throw new HttpError(422, "Chưa cấu hình kích thước " + label + " hợp lệ cho sản phẩm trong đơn.", "GHN_ITEM_DIMENSIONS_REQUIRED");
    return centimeters;
  };
  return { weight, length: dimensionInCm("packLengthMm", "chiều dài"), width: dimensionInCm("packWidthMm", "chiều rộng"), height: dimensionInCm("packHeightMm", "chiều cao") };
}

export async function getGhnStagingPrintUrl(trackingCode: string, config: GhnConfig = defaultConfig) {
  const data = await requestGhn<unknown>("/v2/a5/gen-token", config, { order_codes: [trackingCode] });
  const result = z.object({ token: z.string().trim().min(1) }).safeParse(data);
  if (!result.success) throw new HttpError(502, "GHN staging không trả về token in hợp lệ.", "GHN_PRINT_TOKEN_MISSING");

  const printUrl = new URL("/a5/public-api/printA5", stagingOrigin);
  printUrl.searchParams.set("token", result.data.token);
  return printUrl.toString();
}

export async function createGhnStagingShipment(input: GhnShipmentInput, config: GhnConfig = defaultConfig) {
  const measurements = packageMeasurements(input);
  const newAddressNames = await getNewAddressNames(input, config);
  const province = newAddressNames.province;
  const ward = newAddressNames.ward;
  const address = [input.addressDetail, ward, province].filter(Boolean).join(", ");
  const response = await requestGhn<{ order_code?: unknown; total_fee?: unknown; expected_delivery_time?: unknown }>("/v2/shipping-order/create", config, {
    client_order_code: input.code,
    payment_type_id: input.shippingFeeCustomerVnd > 0 ? 2 : 1,
    required_note: config.requiredNote,
    to_name: input.customerName,
    to_phone: input.phone,
    to_address: address,
    to_ward_name: ward,
    is_new_to_address: true,
    to_province_name: province,
    cod_amount: input.codAmountVnd,
    service_type_id: measurements.weight >= 20_000 ? 5 : 2,
    weight: measurements.weight,
    length: measurements.length,
    width: measurements.width,
    height: measurements.height,
    content: input.items.map((item) => item.productName).join(", ").slice(0, 2000),
    items: input.items.map((item) => ({
      name: item.productName,
      code: item.sku,
      quantity: item.quantity,
      price: item.unitPriceVnd,
      weight: item.variant.weightG,
      length: Math.ceil((item.variant.packLengthMm ?? 0) / 10),
      width: Math.ceil((item.variant.packWidthMm ?? 0) / 10),
      height: Math.ceil((item.variant.packHeightMm ?? 0) / 10),
    })),
  });

  if (typeof response.order_code !== "string" || !response.order_code) throw new HttpError(502, "GHN staging không trả về mã vận đơn.", "GHN_TRACKING_CODE_MISSING");
  const fee = response.total_fee;
  const feeGrossVnd = typeof fee === "number" && Number.isSafeInteger(fee) && fee >= 0 ? fee : input.shippingFeeGrossVnd;
  return {
    provider: "GHN",
    trackingCode: response.order_code,
    status: "WAITING_FOR_PICKUP",
    feeGrossVnd,
    codAmountVnd: input.codAmountVnd,
    rawPayload: { environment: "staging", expectedDeliveryTime: typeof response.expected_delivery_time === "string" ? response.expected_delivery_time : null },
  };
}
