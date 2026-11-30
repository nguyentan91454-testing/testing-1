import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { ensureDemoProductImage, loadDemoProductImages } from "./demo-images.js";

dotenv.config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });
const prisma = new PrismaClient();

try {
  const images = await loadDemoProductImages();
  const products = await prisma.product.findMany({
    where: { slug: { in: [...images.keys()] } },
    select: { id: true, slug: true, name: true },
  });
  for (const product of products) {
    await ensureDemoProductImage(prisma, product, images.get(product.slug)!);
  }
  console.log("Checked catalog images for " + products.length + " demo products.");
} finally {
  await prisma.$disconnect();
}
