import { NextRequest, NextResponse } from "next/server";

import { isAdminSecret, requireServiceAuth } from "@/lib/auth";
import { CheckoutNotConfiguredError, getCheckoutProvider } from "@/lib/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/checkout {userId, product, priceId?, successUrl?}
 * CheckoutProvider 统一入口（v1 只接 Paddle）。
 * PADDLE 未配置时返回 503 NOT_CONFIGURED（grant 通道是唯一开通方式）。
 */
export async function POST(req: NextRequest) {
  const denied = requireServiceAuth(req);
  const adminHeader = req.headers.get("x-admin-secret");
  if (denied && !isAdminSecret(adminHeader)) return denied;

  let body: { userId?: unknown; product?: unknown; priceId?: unknown; successUrl?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ code: "INVALID_BODY", error: "请求体必须是 JSON" }, { status: 400 });
  }
  const userId = typeof body.userId === "string" ? body.userId : "";
  const product = typeof body.product === "string" ? body.product : "";
  if (!userId || !product) {
    return NextResponse.json({ code: "INVALID_BODY", error: "userId 与 product 必填" }, { status: 400 });
  }

  const provider = getCheckoutProvider();
  if (!provider.configured) {
    return NextResponse.json(
      {
        code: "NOT_CONFIGURED",
        error: "支付通道未开通（PADDLE_VENDOR_ID / PADDLE_API_KEY 未配置）；请联系管理员走 grant 通道",
      },
      { status: 503 },
    );
  }

  try {
    const result = await provider.createCheckout({
      userId,
      product,
      ...(typeof body.priceId === "string" ? { priceId: body.priceId } : {}),
      ...(typeof body.successUrl === "string" ? { successUrl: body.successUrl } : {}),
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof CheckoutNotConfiguredError) {
      return NextResponse.json({ code: "NOT_CONFIGURED", error: err.message }, { status: 503 });
    }
    console.error("[checkout] 创建失败：", err);
    return NextResponse.json({ code: "CHECKOUT_FAILED", error: "创建支付会话失败" }, { status: 502 });
  }
}
