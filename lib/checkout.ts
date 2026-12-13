/**
 * 支付网关：CheckoutProvider 统一接口 + Paddle 适配器（v1 就绪，账号未开通）。
 *
 * 决策说明：webhook 验签采用 Paddle Billing（新 API）的 HMAC-SHA256 规范
 * （Paddle-Signature: ts=..;h1=..，签名载荷为 `${ts}:${rawBody}`），
 * 配合 PADDLE_WEBHOOK_SECRET。Adapter 接口隔离，后续切换/共存其他网关只动本文件。
 */

export interface CheckoutInput {
  userId: string;
  product: string;
  priceId?: string;
  successUrl?: string;
}

export interface CheckoutResult {
  checkoutUrl: string;
  provider: string;
}

export interface CheckoutProvider {
  readonly id: string;
  readonly configured: boolean;
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
}

class PaddleCheckoutProvider implements CheckoutProvider {
  readonly id = "paddle";

  get configured(): boolean {
    return Boolean(process.env.PADDLE_VENDOR_ID?.trim() && process.env.PADDLE_API_KEY?.trim());
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const vendorId = process.env.PADDLE_VENDOR_ID?.trim();
    const apiKey = process.env.PADDLE_API_KEY?.trim();
    if (!vendorId || !apiKey) {
      throw new CheckoutNotConfiguredError();
    }
    // Paddle Billing checkout transaction API（2026 现行）。
    const res = await fetch("https://api.paddle.com/transactions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        items: [{ price_id: input.priceId, quantity: 1 }],
        "custom_data": { userId: input.userId, product: input.product },
        ...(input.successUrl ? { checkout: { url: input.successUrl } } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Paddle checkout 失败 HTTP ${res.status}：${text.slice(0, 200)}`);
    }
    const body = (await res.json()) as { data?: { id?: string; checkout?: { url?: string } } };
    const url = body.data?.checkout?.url;
    if (!url) throw new Error("Paddle checkout 响应缺少 checkout.url");
    return { checkoutUrl: url, provider: this.id };
  }
}

export class CheckoutNotConfiguredError extends Error {
  constructor() {
    super("PADDLE_VENDOR_ID / PADDLE_API_KEY 未配置，支付通道未开通");
  }
}

export function getCheckoutProvider(): CheckoutProvider {
  return new PaddleCheckoutProvider();
}

// ---------------- webhook 验签（Paddle Billing HMAC-SHA256） ----------------

import { createHmac, timingSafeEqual } from "node:crypto";

export interface PaddleSignatureParts {
  ts: string;
  h1: string;
}

/** 解析 Paddle-Signature 头：`ts=1234567890;h1=<hex>`。 */
export function parsePaddleSignature(header: string | null): PaddleSignatureParts | null {
  if (!header) return null;
  const parts = header.split(";").map((p) => p.trim().split("="));
  const ts = parts.find(([k]) => k === "ts")?.[1];
  const h1 = parts.find(([k]) => k === "h1")?.[1];
  if (!ts || !h1 || !/^\d{1,15}$/.test(ts) || !/^[0-9a-f]{64}$/.test(h1)) return null;
  return { ts, h1 };
}

export function computePaddleH1(secret: string, ts: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${ts}:${rawBody}`).digest("hex");
}

/** 完整验签：签名合法且时间戳在 5 分钟窗口内。 */
export function verifyPaddleWebhook(secret: string, rawBody: string, signatureHeader: string | null, now: number = Date.now()): { ok: boolean; reason?: string } {
  const parts = parsePaddleSignature(signatureHeader);
  if (!parts) return { ok: false, reason: "INVALID_SIGNATURE_HEADER" };
  const age = now / 1000 - Number(parts.ts);
  if (Math.abs(age) > 300) return { ok: false, reason: "TIMESTAMP_OUT_OF_WINDOW" };
  const expected = computePaddleH1(secret, parts.ts, rawBody);
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.h1);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "SIGNATURE_MISMATCH" };
  return { ok: true };
}

export interface PaddleEventLike {
  event_type?: string;
  data?: {
    id?: string;
    status?: string;
    custom_data?: { userId?: string; product?: string };
    items?: Array<{ price?: { id?: string } }>;
    current_billing_period?: { ends_at?: string };
    next_billed_at?: string;
  };
}

/** 把 Paddle 事件映射成订阅状态写入（subscription_activated / canceled / updated）。 */
export function mapPaddleEventToSubscription(event: PaddleEventLike): {
  userId: string;
  product: string;
  tier: "pro";
  status: "active" | "canceled" | "past_due" | "paused";
  paddleSubscriptionId: string;
  paddlePriceId?: string;
  expiresAt: Date | null;
} | null {
  const userId = event.data?.custom_data?.userId;
  const subscriptionId = event.data?.id;
  if (!userId || !subscriptionId) return null;
  const statusByEvent: Record<string, "active" | "canceled" | "past_due" | "paused"> = {
    subscription_activated: "active",
    subscription_resumed: "active",
    subscription_updated: "active",
    subscription_canceled: "canceled",
    subscription_past_due: "past_due",
    subscription_paused: "paused",
  };
  const status = statusByEvent[event.event_type ?? ""];
  if (!status) return null;
  const endsAt = event.data?.current_billing_period?.ends_at ?? event.data?.next_billed_at ?? null;
  return {
    userId,
    product: event.data?.custom_data?.product ?? "relay",
    tier: "pro",
    status,
    paddleSubscriptionId: subscriptionId,
    paddlePriceId: event.data?.items?.[0]?.price?.id,
    expiresAt: endsAt ? new Date(endsAt) : null,
  };
}
