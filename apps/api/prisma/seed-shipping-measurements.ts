import { Prisma, type PrismaClient } from "@prisma/client";

// Estimated packed measurements for the demo catalog and GHN staging.
// Per SKU: weight in grams, then length, width and height in millimeters.
const packages: Record<string, readonly [weightG: number, lengthMm: number, widthMm: number, heightMm: number]> = {
  "HA-AIR-011": [10500, 420, 420, 740],
  "HA-AIR-012": [6000, 320, 320, 590],
  "HA-AIR-013": [4000, 480, 240, 480],
  "HA-AIR-014": [5000, 430, 430, 200],
  "HA-AIR-015": [2500, 420, 200, 230],
  "HA-AIR-016": [5000, 350, 320, 700],
  "HA-AIR-017": [2500, 250, 220, 380],
  "HA-KIT-019": [12000, 460, 410, 360],
  "HA-KIT-020": [8000, 380, 380, 390],
  "HA-KIT-021": [4500, 320, 280, 260],
  "HA-KIT-022": [6000, 380, 340, 300],
  "HA-KIT-023": [2000, 250, 220, 280],
  "HA-KIT-024": [1500, 420, 150, 150],
  "HA-KIT-025": [4000, 250, 250, 430],
  "HA-KIT-026": [18000, 600, 500, 400],
  "HA-KIT-027": [1800, 260, 160, 220],
  "HA-KIT-028": [1500, 240, 240, 260],
  "HA-KIT-029": [2500, 270, 270, 350],
  "HA-KIT-030": [6500, 410, 330, 330],
  "HA-KIT-031": [2500, 440, 220, 160],
  "HA-UTL-005": [2300, 340, 180, 200],
  "HA-UTL-006": [2000, 430, 180, 200],
  "HA-UTL-007": [2000, 330, 170, 190],
  "HD-ACC-005": [7000, 600, 400, 420],
  "HD-ACC-006": [5000, 500, 450, 450],
  "HD-ARO-005": [4000, 300, 300, 650],
  "HD-LGT-C04": [2500, 500, 350, 150],
  "HD-LGT-T04": [3500, 400, 300, 500],
  "HD-LGT-T05": [3000, 450, 220, 220],
  "HD-LGT-T06": [4000, 400, 400, 550],
  "HD-TBL-007": [3500, 300, 300, 420],
  "HD-TBL-008": [1500, 280, 280, 180],
  "HD-TBL-009": [1200, 180, 180, 300],
  "HD-TBL-010": [2500, 350, 180, 220],
  "HD-TBL-011": [2500, 250, 200, 300],
  "HD-TEX-005": [800, 450, 350, 200],
  "HD-TEX-006": [1500, 400, 300, 200],
  "HD-TEX-007": [2000, 400, 300, 220],
  "HD-WAL-005": [5000, 650, 550, 150],
  "HD-WAL-006": [6000, 800, 600, 150],
  "HD-WAL-007": [500, 650, 100, 100],
  "HD-WAL-008": [500, 650, 100, 100],
};

export function demoPackageFor(sku: string) {
  const [weightG, packLengthMm, packWidthMm, packHeightMm] = packages[sku] ?? [1000, 300, 250, 200];
  return { weightG, packLengthMm, packWidthMm, packHeightMm };
}

export function backfillDemoPackages(prisma: PrismaClient) {
  const measurements = Object.entries(packages).map(([sku, [weight, length, width, height]]) =>
    Prisma.sql`(${sku}, ${weight}::int, ${length}::int, ${width}::int, ${height}::int)`,
  );
  return prisma.$executeRaw(Prisma.sql`
    UPDATE variants AS v SET
      weight_g = CASE WHEN v.weight_g > 0 THEN v.weight_g ELSE m.weight_g END,
      pack_length_mm = CASE WHEN v.pack_length_mm > 0 THEN v.pack_length_mm ELSE m.length_mm END,
      pack_width_mm = CASE WHEN v.pack_width_mm > 0 THEN v.pack_width_mm ELSE m.width_mm END,
      pack_height_mm = CASE WHEN v.pack_height_mm > 0 THEN v.pack_height_mm ELSE m.height_mm END,
      updated_at = NOW()
    FROM (VALUES ${Prisma.join(measurements)}) AS m(sku, weight_g, length_mm, width_mm, height_mm)
    WHERE v.sku = m.sku AND (
      COALESCE(v.weight_g, 0) <= 0 OR COALESCE(v.pack_length_mm, 0) <= 0
      OR COALESCE(v.pack_width_mm, 0) <= 0 OR COALESCE(v.pack_height_mm, 0) <= 0
    )
  `);
}
