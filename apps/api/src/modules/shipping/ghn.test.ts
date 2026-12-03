import { describe, expect, it, vi } from "vitest";
import { createGhnStagingShipment, getGhnStagingPrintUrl, type GhnShipmentInput } from "./ghn.js";

const input: GhnShipmentInput = {
  code: "ORD-TEST-1001",
  customerName: "Nguyen Van A",
  phone: "0987654321",
  province: "Hồ Chí Minh",
  district: "Quận Ninh Kiều",
  ward: "Tân Định",
  addressDetail: "12 Lê Văn Sỹ",
  shippingFeeCustomerVnd: 20_000,
  shippingFeeGrossVnd: 35_000,
  codAmountVnd: 420_000,
  items: [{
    productName: "Đèn bàn",
    sku: "LAMP-1",
    quantity: 1,
    unitPriceVnd: 420_000,
    variant: { weightG: 1_200, packLengthMm: 300, packWidthMm: 300, packHeightMm: 350 },
  }],
};

describe("GHN staging adapter", () => {
  it("maps current address aliases and creates a staging waybill", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 200, data: [{ _id: 1000001, name: "Hồ Chí Minh", status: 1 }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 200, data: [{ _id: 1000002, name: "Phường Tân Định", extension_names: ["Tân Định"], status: 1 }] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 200, data: { order_code: "LADTEST", total_fee: 28_000 } })));

    const result = await createGhnStagingShipment(input, {
      nodeEnv: "test", token: "test-token", shopId: "12345", requiredNote: "KHONGCHOXEMHANG", fetchImpl: fetchMock,
    });

    expect(result).toMatchObject({ provider: "GHN", trackingCode: "LADTEST", feeGrossVnd: 28_000, codAmountVnd: 420_000 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2]![1]?.headers).toMatchObject({ Token: "test-token", ShopId: "12345" });
    expect(JSON.parse(String(fetchMock.mock.calls[2]![1]?.body))).toMatchObject({
      client_order_code: "ORD-TEST-1001", is_new_to_address: true, to_ward_name: "Phường Tân Định", weight: 1_200, service_type_id: 2,
    });
  });

  it("requires credentials and rejects production use", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    await expect(createGhnStagingShipment(input, { nodeEnv: "test", token: "", shopId: "", requiredNote: "KHONGCHOXEMHANG", fetchImpl: fetchMock })).rejects.toMatchObject({ code: "GHN_NOT_CONFIGURED", status: 503 });
    await expect(createGhnStagingShipment(input, { nodeEnv: "production", token: "test-token", shopId: "12345", requiredNote: "KHONGCHOXEMHANG", fetchImpl: fetchMock })).rejects.toMatchObject({ code: "GHN_STAGING_DISABLED", status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requests an ephemeral A5 print token from GHN staging", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({
      code: 200,
      data: { token: "short-lived-print-token" },
    })));

    const url = await getGhnStagingPrintUrl("LADTEST", {
      nodeEnv: "test", token: "test-token", shopId: "12345", requiredNote: "KHONGCHOXEMHANG", fetchImpl: fetchMock,
    });

    expect(url).toBe("https://dev-online-gateway.ghn.vn/a5/public-api/printA5?token=short-lived-print-token");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]![0])).toBe("https://dev-online-gateway.ghn.vn/shiip/public-api/v2/a5/gen-token");
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({ order_codes: ["LADTEST"] });
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe("error");
  });
});
