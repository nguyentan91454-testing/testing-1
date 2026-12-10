import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { corsOrigins, env } from "./config/env.js";
import { errorHandler, HttpError } from "./http/errors.js";
import { logger } from "./lib/logger.js";
import { healthRouter } from "./routes/health.js";
import { apiDocsRouter } from "./routes/api-docs.js";
import { catalogRouter } from "./modules/catalog/catalog.routes.js";
import { adminAuthRouter } from "./modules/auth/auth.routes.js";
import { customerAuthRouter } from "./modules/auth/customer-auth.routes.js";
import { customerAddressRouter } from "./modules/auth/customer-address.routes.js";
import { customerFavoritesRouter } from "./modules/auth/customer-favorites.routes.js";
import { cartRouter } from "./modules/cart/cart.routes.js";
import { checkoutRouter } from "./modules/orders/checkout.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { lightingRouter } from "./modules/lighting/lighting.routes.js";
import { chatRouter } from "./modules/chatbot/chat.routes.js";
import { taxonomyRouter } from "./modules/catalog/taxonomy.routes.js";
import { ghnWebhookRouter } from "./modules/shipping/ghn-webhook.routes.js";
import { recommendationRouter } from "./modules/recommendations/recommendation.routes.js";
import { readProductImage } from "./modules/catalog/product-image-storage.js";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: corsOrigins, credentials: true }));
app.use(express.json({ limit: "32kb" }));
app.use(cookieParser());
app.use(pinoHttp({
  logger,
  genReqId: (request) => request.headers["x-request-id"]?.toString() ?? crypto.randomUUID(),
  serializers: {
    res: (response) => ({ statusCode: response.statusCode }),
    req: (request) => ({
      id: request.id,
      method: request.method,
      url: request.url?.split("?", 1)[0],
      remoteAddress: request.remoteAddress,
    }),
  },
}));
app.use(rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: "draft-8", legacyHeaders: false }));
if (env.NODE_ENV === "development") app.use("/api/docs", apiDocsRouter);
app.use("/api/v1/health", healthRouter);
app.use("/api/v1/products", catalogRouter);
app.get("/api/v1/catalog-images/:filename", async (request, response, next) => {
  try {
    const image = await readProductImage(request.params.filename);
    if (!image) { response.status(404).end(); return; }
    response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    response.type(image.contentType).send(image.bytes);
  } catch (error) { next(error); }
});
app.use("/api/v1/recommendations", recommendationRouter);
app.use("/api/v1", taxonomyRouter);
app.use("/api/v1/lighting", lightingRouter);
app.use("/api/v1/chat", chatRouter);
app.use("/api/v1/admin/auth", adminAuthRouter);
app.use("/api/v1/auth", customerAuthRouter);
app.use("/api/v1/auth/addresses", customerAddressRouter);
app.use("/api/v1/auth/favorites", customerFavoritesRouter);
app.use("/api/v1/cart", cartRouter);
app.use("/api/v1/orders", checkoutRouter);
app.use("/api/v1/webhooks/ghn", ghnWebhookRouter);
app.use("/api/v1/admin", adminRouter);
app.use((_request, _response, next) => next(new HttpError(404, "Không tìm thấy tài nguyên", "NOT_FOUND")));
app.use(errorHandler);

if (env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

