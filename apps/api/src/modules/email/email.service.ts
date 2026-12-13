import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import nodemailer from "nodemailer";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { HttpError } from "../../http/errors.js";
import { prisma } from "../../lib/prisma.js";
import { renderOrderEmail, renderPasswordResetEmail, renderVerificationEmail, type OrderEmailType, type RenderedEmail } from "./email.templates.js";
import { orderEmailImages, type InlineEmailImage } from "./email.order-images.js";
import { createOrderTrackingToken, matchesOrderTrackingToken } from "../orders/mock-payment.js";

const queueName = "send-order-emails";
const emailTypeSchema = z.enum(["ORDER_CONFIRMATION", "PAYMENT_RECEIVED", "ORDER_SHIPPED", "ORDER_DELIVERED", "ORDER_CANCELLED"]);
type EmailJobData = { logId?: string; sweep?: boolean };
type EmailDb = Prisma.TransactionClient | PrismaClient;
let boss: PgBoss | null = null;

export async function sendVerificationEmail(input: { email: string; name: string; token: string }): Promise<void> {
  const verificationUrl = `${env.API_BASE_URL.replace(/\/$/, "")}/api/v1/auth/verify-email?token=${encodeURIComponent(input.token)}`;
  const rendered = renderVerificationEmail({ name: input.name, verificationUrl });
  await sendAccountEmail(input.email, rendered);
}

export async function sendPasswordResetEmail(input: { email: string; name: string; token: string }): Promise<void> {
  const resetUrl = new URL("/reset-password", env.APP_BASE_URL);
  resetUrl.hash = new URLSearchParams({ token: input.token }).toString();
  await sendAccountEmail(input.email, renderPasswordResetEmail({ name: input.name, resetUrl: resetUrl.toString() }));
}

async function sendAccountEmail(email: string, rendered: RenderedEmail): Promise<void> {
  try {
    if (env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
      const transport = nodemailer.createTransport({
        host: "smtp.gmail.com", port: 465, secure: true,
        auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD },
        connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 15_000,
      });
      await transport.sendMail({ from: { name: "Konyappi Shop", address: env.GMAIL_USER }, to: email, ...rendered });
      return;
    }
    if (!env.RESEND_API_KEY) {
      if (env.NODE_ENV !== "development") throw new HttpError(503, "Dịch vụ email xác minh chưa được cấu hình. Vui lòng thử lại sau.", "VERIFICATION_EMAIL_UNAVAILABLE");
      const transport = nodemailer.createTransport({
        host: env.MAILPIT_SMTP_HOST, port: env.MAILPIT_SMTP_PORT, secure: false,
        connectionTimeout: 5_000, greetingTimeout: 5_000, socketTimeout: 5_000,
      });
      await transport.sendMail({ from: env.EMAIL_FROM, to: email, ...rendered });
      logger.info("Verification email delivered to Mailpit; open http://localhost:8025 (development only)");
      return;
    }
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [email], subject: rendered.subject, html: rendered.html, text: rendered.text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!result.ok) throw new Error(`Resend request failed with HTTP ${result.status}`);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "Chưa thể gửi email xác minh. Vui lòng thử gửi lại sau.", "VERIFICATION_EMAIL_UNAVAILABLE");
  }
}

async function sendRenderedEmail(input: { to: string; rendered: RenderedEmail; attachments: InlineEmailImage[]; idempotencyKey?: string }): Promise<string> {
  if (env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true,
      auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD },
      connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    });
    const sent = await transport.sendMail({ from: { name: "Konyappi Shop", address: env.GMAIL_USER }, to: input.to, ...input.rendered, attachments: input.attachments });
    return typeof sent.messageId === "string" ? sent.messageId : "smtp";
  }
  if (env.RESEND_API_KEY) {
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [input.to],
        ...input.rendered,
        ...(input.attachments.length > 0 && {
          attachments: input.attachments.map(({ filename, content, cid }) => ({
            filename,
            content: content.toString("base64"),
            content_id: cid,
          })),
        }),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const response = await result.json().catch(() => ({})) as { id?: unknown };
    if (!result.ok || typeof response.id !== "string") throw new Error(`Resend request failed with HTTP ${result.status}`);
    return response.id;
  }
  if (env.NODE_ENV === "development" || env.NODE_ENV === "test") {
    const transport = nodemailer.createTransport({
      host: env.MAILPIT_SMTP_HOST, port: env.MAILPIT_SMTP_PORT, secure: false,
      connectionTimeout: 5_000, greetingTimeout: 5_000, socketTimeout: 5_000,
    });
    const sent = await transport.sendMail({ from: env.EMAIL_FROM, to: input.to, ...input.rendered, attachments: input.attachments });
    return typeof sent.messageId === "string" ? sent.messageId : "mailpit";
  }
  throw new Error("No transactional email provider is configured");
}

export function hashEmailAddress(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

export async function recordOrderEmail(db: EmailDb, orderId: string, type: OrderEmailType, email: string): Promise<string> {
  const log = await db.emailLog.create({
    data: { orderId, type, toHash: hashEmailAddress(email), status: "QUEUED" },
    select: { id: true },
  });
  return log.id;
}

export async function notifyEmailWorker(logId: string): Promise<void> {
  if (!boss) return;
  try {
    await boss.send(queueName, { logId }, { singletonKey: `email-log-${logId}`, retryLimit: 5, retryDelay: 30 });
  } catch (error) {
    logger.warn({ err: error, logId }, "Could not enqueue email log; the outbox sweep will retry");
  }
}

async function deliverEmail(logId: string): Promise<void> {
  const log = await prisma.emailLog.findUnique({
    where: { id: logId },
    include: { order: { include: { items: true, shipment: true } } },
  });
  if (!log || log.status === "SENT" || log.status === "SKIPPED") return;

  const type = emailTypeSchema.parse(log.type);
  await prisma.emailLog.update({ where: { id: logId }, data: { status: "SENDING", error: null } });
  try {
    const tracking = createOrderTrackingToken(log.order.id, log.order.createdAt);
    const orderUrl = `${env.APP_BASE_URL.replace(/\/$/, "")}/orders/track?code=${encodeURIComponent(log.order.code)}`;
    const trackingUrl = matchesOrderTrackingToken(tracking.token, log.order.trackingTokenHash)
      ? `${orderUrl}#token=${encodeURIComponent(tracking.token)}`
      : type === "ORDER_DELIVERED" ? orderUrl : null;
    const items = log.order.items;
    const imageUrls = new Map<string, string>();
    if (type !== "PAYMENT_RECEIVED") {
      const variants = await prisma.variant.findMany({
        where: { id: { in: items.filter((item) => !item.bundleId).map((item) => item.variantId) } },
        select: {
          id: true,
          images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true } },
          product: {
            select: {
              images: { where: { variantId: null }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true } },
            },
          },
        },
      });
      for (const variant of variants) {
        const url = variant.images[0]?.url ?? variant.product.images[0]?.url;
        if (url) imageUrls.set(variant.id, url);
      }
    }
    const { attachments, sources } = await orderEmailImages([...imageUrls.values()]);
    const rendered = renderOrderEmail(type, {
      ...log.order,
      trackingUrl,
      items: items.map((item) => {
        const imageSrc = item.bundleId ? undefined : sources.get(imageUrls.get(item.variantId) ?? "");
        return imageSrc ? { ...item, imageSrc } : item;
      }),
    });
    const providerId = await sendRenderedEmail({ to: log.order.email, rendered, attachments, idempotencyKey: log.id });
    await prisma.emailLog.update({ where: { id: logId }, data: { status: "SENT", providerId, error: null } });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 2000) : "Unknown email delivery error";
    await prisma.emailLog.update({ where: { id: logId }, data: { status: "FAILED", error: message } });
    throw error;
  }
}

async function sweepOutbox(): Promise<void> {
  const logs = await prisma.emailLog.findMany({ where: { status: "QUEUED" }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 100 });
  for (const log of logs) await notifyEmailWorker(log.id);
}

export async function startEmailWorker(pgBoss: PgBoss): Promise<void> {
  boss = pgBoss;
  await boss.createQueue(queueName, { policy: "standard" });
  await boss.work<EmailJobData>(queueName, { batchSize: 1, localConcurrency: 5 }, async (jobs) => {
    const job = jobs[0];
    if (!job) return;
    if (job.data.logId) await deliverEmail(job.data.logId);
    else await sweepOutbox();
  });
  await boss.schedule(queueName, "* * * * *", { sweep: true }, { key: "email-outbox-sweep", singletonKey: "email-outbox-sweep", missed: "once" });
  logger.info({ queueName }, "Transactional email worker started");
}
