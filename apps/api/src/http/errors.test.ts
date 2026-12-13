import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { errorHandler } from "./errors.js";

describe("validation errors", () => {
  it("reports each invalid field and its constraint in Vietnamese", () => {
    const result = z.object({
      email: z.string().email(),
      totalLimit: z.number().int().positive(),
      items: z.array(z.object({ quantity: z.number().min(1) })),
    }).safeParse({ email: "test@gmail", totalLimit: 0, items: [{ quantity: 0 }] });
    if (result.success) throw new Error("Expected validation to fail");

    const json = vi.fn();
    const response = { status: vi.fn().mockReturnValue({ json }) };
    errorHandler(result.error, {} as never, response as never, vi.fn());

    const body = json.mock.calls[0]![0];
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(body.message).toContain("Email chưa đúng định dạng email");
    expect(body.message).toContain("Giới hạn lượt dùng phải lớn hơn 0");
    expect(body.message).toContain("Sản phẩm / mục 1 / Số lượng phải lớn hơn hoặc bằng 1");
    expect(body.issues[0].path).toEqual(["email"]);
  });

  it("preserves an explicit Vietnamese schema message", () => {
    const result = z.object({ phone: z.string().regex(/^0/, "Số điện thoại phải bắt đầu bằng 0.") }).safeParse({ phone: "123" });
    if (result.success) throw new Error("Expected validation to fail");
    const json = vi.fn();
    errorHandler(result.error, {} as never, { status: vi.fn().mockReturnValue({ json }) } as never, vi.fn());
    expect(json.mock.calls[0]![0].message).toBe("Số điện thoại phải bắt đầu bằng 0.");
  });
});
