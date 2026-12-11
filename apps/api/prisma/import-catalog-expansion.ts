import { PrismaClient } from "@prisma/client";
import { seedCatalogExpansion } from "./seed-catalog-expansion.js";

const prisma = new PrismaClient();
try {
  console.log(JSON.stringify(await seedCatalogExpansion(prisma)));
} finally {
  await prisma.$disconnect();
}
