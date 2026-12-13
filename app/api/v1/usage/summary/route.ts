import { NextRequest, NextResponse } from "next/server";

import { requireAdminAuth } from "@/lib/auth";
import { summarizeUsage, totalsByProduct, type LedgerRow } from "@/lib/usage";
import { connectBillingDb, UsageLedgerModel } from "@/providers/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/usage/summary?userId=&from=&to=&groupBy=product|day
 * 成本可见核心：token/请求/金额按产品/按天聚合。
 * 鉴权：管理员 cookie 或 x-admin-secret（内部看板调用）。
 */
export async function GET(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const userId = url.searchParams.get("userId");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const groupBy = url.searchParams.get("groupBy") === "day" ? "day" : "product";

  const filter: Record<string, unknown> = {};
  if (userId) filter.userId = userId;
  const at: Record<string, Date> = {};
  if (from) {
    const d = new Date(from);
    if (!Number.isNaN(d.getTime())) at.$gte = d;
  }
  if (to) {
    const d = new Date(to);
    if (!Number.isNaN(d.getTime())) at.$lte = d;
  }
  if (Object.keys(at).length) filter.at = at;

  await connectBillingDb();
  const docs = await UsageLedgerModel.find(filter).lean();
  const rows: LedgerRow[] = docs.map((d) => ({
    product: d.product,
    metric: d.metric,
    amount: d.amount,
    costMicros: d.costMicros ?? null,
    at: d.at instanceof Date ? d.at : new Date(d.at),
  }));

  return NextResponse.json({
    filter: { userId, from, to, groupBy },
    count: rows.length,
    summary: summarizeUsage(rows, groupBy),
    totals: totalsByProduct(rows),
  });
}
