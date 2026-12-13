import { NextRequest, NextResponse } from "next/server";

import { requireServiceAuth } from "@/lib/auth";
import { resolveEntitlement } from "@/lib/entitlement";
import { connectBillingDb, SubscriptionModel } from "@/providers/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/entitlement?userId=&product= → {tier, active, features}
 * 统一权益校验：供 arena 配额检查等各站调用（service-key 鉴权）。
 */
export async function GET(req: NextRequest) {
  const denied = requireServiceAuth(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const userId = url.searchParams.get("userId");
  const product = url.searchParams.get("product") ?? "";
  if (!userId || !product) {
    return NextResponse.json({ code: "INVALID_PARAMS", error: "userId 与 product 必填" }, { status: 400 });
  }

  await connectBillingDb();
  const sub = await SubscriptionModel.findOne({ userId, product }).lean();
  return NextResponse.json(
    resolveEntitlement(userId, product, sub ?? null),
    { headers: { "Cache-Control": "no-store" } },
  );
}
