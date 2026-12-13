import { NextRequest, NextResponse } from "next/server";

import { mapPaddleEventToSubscription, verifyPaddleWebhook } from "@/lib/checkout";
import { connectBillingDb, SubscriptionModel } from "@/providers/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/webhooks/paddle — Paddle webhook 验签 + 订阅状态写 Mongo。
 * 验签采用 Paddle Billing HMAC-SHA256（Paddle-Signature: ts=..;h1=..）。
 * 验签失败一律 403；合法事件按 event_type upsert subscriptions。
 */
export async function POST(req: NextRequest) {
  const secret = process.env.PADDLE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ code: "NOT_CONFIGURED", error: "PADDLE_WEBHOOK_SECRET 未配置" }, { status: 503 });
  }

  const rawBody = await req.text();
  const verified = verifyPaddleWebhook(secret, rawBody, req.headers.get("paddle-signature"));
  if (!verified.ok) {
    return NextResponse.json({ code: "SIGNATURE_INVALID", reason: verified.reason }, { status: 403 });
  }

  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ code: "INVALID_BODY", error: "请求体必须是 JSON" }, { status: 400 });
  }

  const sub = mapPaddleEventToSubscription(event as never);
  if (!sub) {
    // 非订阅类事件（transaction.* 等）验签通过即确认，避免 webhook 重试风暴。
    return NextResponse.json({ ok: true, ignored: true });
  }

  await connectBillingDb();
  await SubscriptionModel.updateOne(
    { userId: sub.userId, product: sub.product },
    {
      $set: {
        tier: sub.tier,
        status: sub.status,
        source: "paddle",
        expiresAt: sub.expiresAt,
        paddleSubscriptionId: sub.paddleSubscriptionId,
        ...(sub.paddlePriceId ? { paddlePriceId: sub.paddlePriceId } : {}),
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
  return NextResponse.json({ ok: true });
}
