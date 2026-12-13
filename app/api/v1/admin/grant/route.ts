import { NextRequest, NextResponse } from "next/server";

import { isAdminSecret } from "@/lib/auth";
import { grantExpiry } from "@/lib/entitlement";
import { connectBillingDb, SubscriptionModel } from "@/providers/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/admin/grant?userId=&product=&days=N|0
 * 白名单发放（BILLING_ADMIN_SECRET，沿用 arena grant 语义）：
 * - days=N：从现在起 N 天 Pro（未到期则顺延语义见 arena——v1 简化为「未到期则从原到期时间累加」）
 * - days=0：回收（降回 free）
 * - days=-1 或留空：长期有效
 * PADDLE env 未配置时这是唯一开通通道。
 */
export async function GET(req: NextRequest) {
  if (!isAdminSecret(req.headers.get("x-admin-secret"))) {
    return NextResponse.json({ code: "UNAUTHORIZED", error: "需要管理员权限" }, { status: 401 });
  }

  const url = new URL(req.url);
  const userId = url.searchParams.get("userId");
  const product = url.searchParams.get("product");
  const daysParam = url.searchParams.get("days");
  if (!userId || !product) {
    return NextResponse.json({ code: "INVALID_PARAMS", error: "userId 与 product 必填" }, { status: 400 });
  }

  await connectBillingDb();

  // 回收：降回 free
  if (daysParam === "0") {
    await SubscriptionModel.updateOne(
      { userId, product },
      { $set: { tier: "free", status: "canceled", source: "grant", expiresAt: new Date(), updatedAt: new Date() } },
      { upsert: true },
    );
    return NextResponse.json({ ok: true, userId, product, tier: "free" });
  }

  // 长期有效：days 未传或 -1
  let expiresAt: Date | null = null;
  let days: number | null = null;
  if (daysParam !== null && daysParam !== "-1") {
    const n = Number(daysParam);
    if (!Number.isInteger(n) || n <= 0) {
      return NextResponse.json({ code: "INVALID_PARAMS", error: "days 必须是正整数、0（回收）或 -1（长期）" }, { status: 400 });
    }
    days = n;
    expiresAt = grantExpiry(n);
    // 顺延语义：已有更晚到期时间的 Pro 不缩短
    const existing = await SubscriptionModel.findOne({ userId, product }).lean();
    if (existing?.expiresAt && existing.tier === "pro" && existing.status === "active" && existing.expiresAt > (expiresAt as Date)) {
      expiresAt = existing.expiresAt;
    }
  }

  await SubscriptionModel.updateOne(
    { userId, product },
    { $set: { tier: "pro", status: "active", source: "grant", expiresAt, updatedAt: new Date() } },
    { upsert: true },
  );
  return NextResponse.json({ ok: true, userId, product, tier: "pro", days, expiresAt: expiresAt ? expiresAt.toISOString() : null });
}
