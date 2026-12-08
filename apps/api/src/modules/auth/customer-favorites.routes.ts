import { Router } from "express";
import { z } from "zod";
import { requireCustomer } from "../../http/customer-auth.js";
import { HttpError } from "../../http/errors.js";
import { prisma } from "../../lib/prisma.js";

export const customerFavoritesRouter = Router();

customerFavoritesRouter.use(requireCustomer, (request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  const expectedCustomer = request.get("x-favorites-customer");
  if (expectedCustomer && expectedCustomer !== request.customer!.id) {
    return next(new HttpError(409, "Phiên đăng nhập đã thay đổi. Vui lòng tải lại trang.", "CUSTOMER_CHANGED"));
  }
  next();
});

customerFavoritesRouter.get("/", async (request, response) => {
  const favorites = await prisma.customerFavorite.findMany({
    where: { userId: request.customer!.id },
    select: { productId: true },
    orderBy: [{ createdAt: "desc" }, { productId: "asc" }],
  });
  response.json({ success: true, data: favorites.map(({ productId }) => productId) });
});

// The same idempotent operation saves one product or imports a guest list.
customerFavoritesRouter.post("/", async (request, response) => {
  const { productIds } = z.object({ productIds: z.array(z.uuid()).min(1).max(50) }).parse(request.body);
  const userId = request.customer!.id;
  const products = await prisma.$transaction(async (tx) => {
    const available = await tx.product.findMany({
      where: { id: { in: productIds }, status: "ACTIVE", isActive: true },
      select: { id: true },
    });
    if (available.length) {
      await tx.customerFavorite.createMany({
        data: available.map(({ id }) => ({ userId, productId: id })),
        skipDuplicates: true,
      });
    }
    return available;
  });
  response.json({ success: true, data: products.map(({ id }) => id) });
});

customerFavoritesRouter.delete("/:productId", async (request, response) => {
  const productId = z.uuid().parse(request.params.productId);
  await prisma.customerFavorite.deleteMany({ where: { userId: request.customer!.id, productId } });
  response.status(204).end();
});
