import dotenv from "dotenv";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const apiRoot = basename(sourceRoot) === "dist" ? dirname(sourceRoot) : sourceRoot;
dotenv.config({ path: resolve(apiRoot, "../../.env") });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_CORS_ORIGINS: z.string().default("http://localhost:3000"),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32).default("development-only-change-this-secret-32chars"),
  ADMIN_BOOTSTRAP_EMAIL: z.string().email().default("admin@example.test"),
  ADMIN_BOOTSTRAP_PASSWORD: z.string().min(12).default("change-me-before-use"),
  AI_PROVIDER: z.enum(["mock", "gemini", "openai", "groq"]).default("mock"),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  OPENAI_API_KEY: z.string().optional().default(""),
  OPENAI_MODEL: z.string().default("gpt-4o-mini"),
  GROQ_API_KEY: z.string().trim().default(""),
  GROQ_MODEL: z.string().trim().min(1).default("openai/gpt-oss-120b"),
  GROQ_FALLBACK_MODELS: z.string().default("").transform((value) => value.split(",").map((model) => model.trim()).filter(Boolean)),
  ALLOW_MOCK_PAYMENTS: z.enum(["true", "false"]).default("false"),
  GHN_MODE: z.enum(["mock", "staging"]).default("mock"),
  GHN_TOKEN: z.string().trim().default(""),
  GHN_SHOP_ID: z.string().trim().default("").refine((value) => !value || /^\d+$/.test(value), "GHN_SHOP_ID must be a positive integer"),
  GHN_REQUIRED_NOTE: z.enum(["KHONGCHOXEMHANG", "CHOXEMHANGKHONGTHU", "CHOTHUHANG"]).default("KHONGCHOXEMHANG"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  API_BASE_URL: z.string().url().default("http://localhost:4000"),
  FIREBASE_PROJECT_ID: z.string().regex(/^[a-z0-9-]{6,30}$/).or(z.literal("")).default(""),
  RESEND_API_KEY: z.string().default(""),
  GMAIL_USER: z.union([z.literal(""), z.string().email()]).default(""),
  GMAIL_APP_PASSWORD: z.string().default("").transform((value) => value.replace(/\s/g, "")),
  R2_ACCOUNT_ID: z.string().default(""),
  R2_ACCESS_KEY_ID: z.string().default(""),
  R2_SECRET_ACCESS_KEY: z.string().default(""),
  R2_PUBLIC_BUCKET: z.string().trim().default("konyappi-shop"),
  R2_PRIVATE_BUCKET: z.string().trim().default("konyappi-shop-private"),
  R2_PUBLIC_BASE_URL: z.string().trim().default("").superRefine((value, context) => {
    if (!value) return;
    try {
      const url = new URL(value);
      if (!value.startsWith("https://") || url.protocol !== "https:" || url.username || url.password || url.search || url.hash || value.includes("\\")) throw new Error("Invalid public base URL");
    } catch {
      context.addIssue({ code: "custom", message: "R2_PUBLIC_BASE_URL must be a valid HTTPS URL" });
    }
  }).transform((value) => value.replace(/\/+$/, "")),
  MAILPIT_SMTP_HOST: z.string().min(1).default("127.0.0.1"),
  MAILPIT_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  EMAIL_FROM: z.string().default("Konyappi Shop <onboarding@resend.dev>"),
}).refine((value) => Boolean(value.GMAIL_USER) === Boolean(value.GMAIL_APP_PASSWORD), {
  message: "Cần cấu hình cả GMAIL_USER và GMAIL_APP_PASSWORD để gửi thư qua Gmail.",
  path: ["GMAIL_USER"],
}).refine((value) => value.NODE_ENV !== "production" || value.GHN_MODE !== "staging", {
  message: "GHN_MODE=staging chỉ được dùng ngoài production.",
  path: ["GHN_MODE"],
});

export const env = envSchema.parse(process.env);
if (env.NODE_ENV === "production") {
  const invalidProductionSettings = [
    env.JWT_ACCESS_SECRET.startsWith("development-only") || env.JWT_ACCESS_SECRET.startsWith("replace-with-") ? "JWT_ACCESS_SECRET" : null,
    env.ADMIN_BOOTSTRAP_PASSWORD === "change-me-before-use" ? "ADMIN_BOOTSTRAP_PASSWORD" : null,
    env.APP_BASE_URL.startsWith("https://") ? null : "APP_BASE_URL must use HTTPS",
    env.API_BASE_URL.startsWith("https://") ? null : "API_BASE_URL must use HTTPS",
    env.API_CORS_ORIGINS.split(",").some((origin) => origin.trim().startsWith("http://localhost")) ? "API_CORS_ORIGINS" : null,
    env.RESEND_API_KEY || env.GMAIL_USER ? null : "RESEND_API_KEY or Gmail SMTP",
  ].filter((value): value is string => value !== null);
  if (invalidProductionSettings.length > 0) throw new Error(`Production environment is not configured: ${invalidProductionSettings.join(", ")}`);
}
export const corsOrigins = env.API_CORS_ORIGINS.split(",").map((origin) => origin.trim());

