import { NextRequest, NextResponse } from "next/server";

import { requireAdminAuth } from "@/lib/auth";
import { connectBillingDb, TraceSpanModel } from "@/providers/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/v1/traces/:traceId — 追踪最小查询：按时间升序返回该 trace 的 span 列表。 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ traceId: string }> }) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  const { traceId } = await params;
  await connectBillingDb();
  const spans = await TraceSpanModel.find({ traceId }).sort({ startedAt: 1 }).lean();
  return NextResponse.json({
    traceId,
    spanCount: spans.length,
    spans: spans.map((s) => ({
      spanId: s.spanId,
      parentSpanId: s.parentSpanId ?? null,
      service: s.service,
      op: s.op,
      durationMs: s.durationMs,
      tokens: s.tokens ?? null,
      costMicros: s.costMicros ?? null,
      status: s.status,
      startedAt: s.startedAt,
    })),
  });
}
