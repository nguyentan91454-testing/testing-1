import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { optionalCustomer } from "../../http/customer-auth.js";
import { prisma } from "../../lib/prisma.js";
import { recommendProducts, recordRecommendationShown } from "./recommendation.service.js";

export const recommendationRouter = Router();
const sessionCookie = "recommendation_session";
const cookieOptions = { httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api/v1/recommendations", maxAge: 30 * 24 * 60 * 60 * 1000 };

recommendationRouter.get("/products/:slug", optionalCustomer, async (request, response, next) => {
  try {
    const { slug } = z.object({ slug: z.string().trim().min(1).max(160) }).parse(request.params);
    const { limit, space, style } = z.object({ limit: z.coerce.number().int().min(1).max(8).default(4), space: z.string().trim().max(80).optional(), style: z.string().trim().max(80).optional() }).parse(request.query);
    const source = await prisma.product.findFirst({ where: { slug, status: "ACTIVE", isActive: true }, select: { id: true } });
    if (!source) return response.status(404).json({ success: false, message: "Không tìm thấy sản phẩm" });
    const sessionId = request.cookies?.[sessionCookie] as string | undefined ?? randomUUID();
    if (!request.cookies?.[sessionCookie]) response.cookie(sessionCookie, sessionId, cookieOptions);
    const result = await recommendProducts({ sourceProductId: source.id, ...(space ? { space } : {}), ...(style ? { style } : {}), limit });
    await recordRecommendationShown(sessionId, result.products.map((product) => product.id as string), "product_detail", result.algorithm, request.customer?.id);
    response.json({ success: true, data: result });
  } catch (error) { next(error); }
});
