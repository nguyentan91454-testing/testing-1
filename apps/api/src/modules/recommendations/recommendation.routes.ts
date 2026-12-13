import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { optionalCustomer } from "../../http/customer-auth.js";
import { prisma } from "../../lib/prisma.js";
import { recommendProducts } from "./recommendation.service.js";
import { publicCatalogImage } from "../catalog/catalog-image.js";

export const recommendationRouter = Router();
const sessionCookie = "shopping_recommendation_session";
const cookieOptions = { httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api/v1", maxAge: 30 * 24 * 60 * 60 * 1000 };

export function readRecommendationSession(request: Request) {
  const cookie = request.cookies?.[sessionCookie];
  if (typeof cookie === "string" && z.uuid().safeParse(cookie).success) return cookie;
  return undefined;
}

export function getRecommendationSession(request: Request, response: Response) {
  const cookie = readRecommendationSession(request);
  if (cookie) return cookie;
  const sessionId = randomUUID();
  response.cookie(sessionCookie, sessionId, cookieOptions);
  return sessionId;
}

const impression = z.object({
  id: z.uuid(), sessionId: z.uuid(), userId: z.string().nullable(), productId: z.uuid(),
  placement: z.enum(["home", "cart", "product_similar", "product_companion", "chat"]),
  algorithm: z.enum(["CONTENT", "COLLABORATIVE", "HYBRID"]), issuedAt: z.number(),
});

function sign(payload: string) {
  return createHmac("sha256", env.JWT_ACCESS_SECRET).update("recommendation:" + payload).digest();
}

export function issueRecommendationEvent(sessionId: string, userId: string | undefined, placement: string, product: { id: string; recommendationSource: string }) {
  const payload = Buffer.from(JSON.stringify({ id: randomUUID(), sessionId, userId: userId ?? null, productId: product.id, placement, algorithm: product.recommendationSource, issuedAt: Date.now() })).toString("base64url");
  return payload + "." + sign(payload).toString("base64url");
}

export async function recordRecommendationEvent(request: Request, token: string, action: "SHOW" | "CLICK" | "ADD_TO_CART", productId?: string) {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return;
  const provided = Buffer.from(signature, "base64url");
  const expected = sign(payload);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return;
  const event = impression.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  if (event.sessionId !== readRecommendationSession(request) || event.userId !== (request.customer?.id ?? null)
    || (productId !== undefined && productId !== event.productId) || Date.now() - event.issuedAt > 86400000) return;
  const { issuedAt: _issuedAt, ...data } = event;
  const flags = action === "CLICK" ? { clicked: true } : action === "ADD_TO_CART" ? { addedToCart: true } : {};
  await prisma.recommendationEvent.createMany({ data: [{ ...data, ...flags }], skipDuplicates: true });
  if (action !== "SHOW") await prisma.recommendationEvent.updateMany({ where: { id: data.id }, data: flags });
}

export async function cartProductIds(request: Request) {
  const token = request.cookies?.cart_session;
  const where = request.customer ? { userId: request.customer.id } : typeof token === "string" && /^[a-f0-9]{64}$/.test(token) ? { sessionId: token, userId: null } : null;
  if (!where) return [];
  const cart = await prisma.cart.findFirst({ where, orderBy: { updatedAt: "desc" }, select: { items: { select: { variant: { select: { productId: true } } } } } });
  return cart?.items.flatMap((item) => item.variant ? [item.variant.productId] : []) ?? [];
}

export async function readRecommendationPreferences(sessionId: string, userId: string | undefined) {
  const history = await prisma.interactionEvent.findMany({
    where: { ...(userId ? { userId } : { sessionId, userId: null }), type: { in: ["VIEW", "ADD_TO_CART", "PURCHASE"] }, productId: { not: null }, ts: { gte: new Date(Date.now() - 7 * 86400000) } },
    orderBy: [{ ts: "desc" }, { id: "desc" }], take: 30, select: { productId: true, type: true },
  });
  const weights = { VIEW: 1, ADD_TO_CART: 3, PURCHASE: 4, FILTER: 0 };
  const preferences = new Map<string, number>();
  for (const [index, event] of history.entries()) {
    if (event.productId) preferences.set(event.productId, Math.max(preferences.get(event.productId) ?? 0, weights[event.type] / (1 + index / 8)));
  }
  return preferences;
}

async function getRecommendations(request: Request, response: Response, placement: string, sourceProductId?: string, mode?: "similar" | "companion") {
  const sessionId = getRecommendationSession(request, response);
  const { limit, space, style, maxPrice, ceilingHeightM, clearanceHeightM } = z.object({ limit: z.coerce.number().int().min(1).max(8).default(4), space: z.string().trim().max(80).optional(), style: z.string().trim().max(80).optional(), maxPrice: z.coerce.number().int().min(0).optional(), ceilingHeightM: z.coerce.number().min(2).max(8).optional(), clearanceHeightM: z.coerce.number().min(0).max(8).optional() }).parse(request.query);
  const [cartIds, preferences] = await Promise.all([
    cartProductIds(request),
    readRecommendationPreferences(sessionId, request.customer?.id),
  ]);
  const anchor = sourceProductId ?? (placement === "cart" ? cartIds[0] : [...preferences].sort((a, b) => b[1] - a[1])[0]?.[0]);
  const options = { ...(anchor ? { sourceProductId: anchor } : {}), excludeProductIds: cartIds, preferences, ...(mode ? { mode } : {}), ...(space ? { space } : {}), ...(style ? { style } : {}), ...(maxPrice === undefined ? {} : { maxPrice }), ...(ceilingHeightM === undefined ? {} : { ceilingHeightM }), ...(clearanceHeightM === undefined ? {} : { clearanceHeightM }), limit };
  if (placement === "cart" && !cartIds.length) return { products: [], algorithm: "CONTENT" };
  const similar = placement === "product_companion" ? await recommendProducts({ ...options, mode: "similar" }) : undefined;
  const result = await recommendProducts({ ...options, ...(similar ? { companionExcludeIds: similar.products.map(({ id }) => id) } : {}) });
  const products = result.products.map((product) => ({
    ...product, images: product.images.map(publicCatalogImage),
    recommendationEventId: issueRecommendationEvent(sessionId, request.customer?.id, placement, product),
  }));
  response.set("Cache-Control", "private, no-store");
  return { ...result, products };
}

recommendationRouter.get("/products/:slug", optionalCustomer, async (request, response, next) => {
  try {
    const { slug } = z.object({ slug: z.string().trim().min(1).max(160) }).parse(request.params);
    const { mode } = z.object({ mode: z.enum(["similar", "companion"]).default("similar") }).parse(request.query);
    const source = await prisma.product.findFirst({ where: { slug, status: "ACTIVE", isActive: true }, select: { id: true } });
    if (!source) return response.status(404).json({ success: false, message: "Không tìm thấy sản phẩm" });
    const result = await getRecommendations(request, response, "product_" + mode, source.id, mode);
    response.json({ success: true, data: result });
  } catch (error) { next(error); }
});

recommendationRouter.get("/:placement", optionalCustomer, async (request, response, next) => {
  try {
    response.set("Cache-Control", "private, no-store");
    const { placement } = z.object({ placement: z.enum(["home", "cart"]) }).parse(request.params);
    response.json({ success: true, data: await getRecommendations(request, response, placement, undefined, placement === "cart" ? "companion" : undefined) });
  } catch (error) { next(error); }
});

recommendationRouter.post("/interactions", optionalCustomer, async (request, response, next) => {
  try {
    const input = z.object({ productId: z.uuid(), type: z.literal("VIEW") }).parse(request.body);
    const sessionId = getRecommendationSession(request, response);
    const product = await prisma.product.findFirst({ where: { id: input.productId, status: "ACTIVE", isActive: true }, select: { id: true } });
    if (product) await prisma.interactionEvent.create({ data: { sessionId, userId: request.customer?.id ?? null, productId: product.id, type: input.type } });
    response.status(204).end();
  } catch (error) { next(error); }
});

recommendationRouter.post("/events/:id", optionalCustomer, async (request, response, next) => {
  try {
    const { id } = z.object({ id: z.string().max(512) }).parse(request.params);
    const { action } = z.object({ action: z.enum(["SHOW", "CLICK"]) }).parse(request.body);
    await recordRecommendationEvent(request, id, action);
    response.status(204).end();
  } catch (error) { next(error); }
});
