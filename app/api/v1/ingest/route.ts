import { NextRequest, NextResponse } from "next/server";

import { requireServiceAuth } from "@/lib/auth";
import { MAX_BATCH_SIZE, partitionEvents } from "@/lib/ingest";
import { connectBillingDb, TraceSpanModel, UsageLedgerModel } from "@/providers/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/v1/ingest — 事件接收（usage.recorded / span.closed，批量 ≤100）。
 * 鉴权：Authorization: Bearer <INGEST_SERVICE_KEYS 之一>。
 * v1 不做持久化队列：入库失败返回 503，由调用方静默丢弃（不重试），仅计数。
 */
export async function POST(req: NextRequest) {
  const denied = requireServiceAuth(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ code: "INVALID_BODY", error: "请求体必须是 JSON" }, { status: 400 });
  }
  const events = (body as { events?: unknown })?.events ?? body;
  if (!Array.isArray(events)) {
    return NextResponse.json({ code: "INVALID_BODY", error: "events 必须是数组" }, { status: 400 });
  }
  if (events.length > MAX_BATCH_SIZE) {
    return NextResponse.json(
      { code: "BATCH_TOO_LARGE", error: `单批最多 ${MAX_BATCH_SIZE} 条事件` },
      { status: 413 },
    );
  }

  const outcome = partitionEvents(events);

  try {
    await connectBillingDb();
    if (outcome.usageEvents.length) {
      await UsageLedgerModel.insertMany(
        outcome.usageEvents.map((e) => ({
          eventId: e.id,
          traceId: e.traceId,
          service: e.service,
          userId: e.payload.userId,
          product: e.payload.product,
          metric: e.payload.metric,
          amount: e.payload.amount,
          costMicros: e.payload.costMicros,
          meta: e.payload.meta,
          actorId: e.actorId ?? null,
          at: new Date(e.at),
        })),
        { ordered: false },
      );
    }
    if (outcome.spanEvents.length) {
      await TraceSpanModel.insertMany(
        outcome.spanEvents.map((e) => ({
          eventId: e.id,
          traceId: e.payload.traceId,
          spanId: e.payload.spanId,
          parentSpanId: e.payload.parentSpanId,
          service: e.payload.service,
          op: e.payload.op,
          durationMs: e.payload.durationMs,
          tokens: e.payload.tokens,
          costMicros: e.payload.costMicros,
          status: e.payload.status,
          startedAt: new Date(e.payload.startedAt),
          at: new Date(e.at),
        })),
        { ordered: false },
      );
    }
  } catch (err) {
    console.error("[ingest] 入库失败：", err);
    return NextResponse.json({ code: "INGEST_FAILED", error: "事件入库失败" }, { status: 503 });
  }

  return NextResponse.json({ accepted: outcome.accepted, rejected: outcome.rejected, errors: outcome.errors });
}
