import { NextResponse } from "next/server";

import { connectBillingDb, mongoose } from "@/providers/mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/health — 状态页探针目标。{ok, deps:{mongo}} */
export async function GET() {
  let mongo = false;
  try {
    await connectBillingDb();
    mongo = mongoose.connection.readyState === 1;
  } catch {
    mongo = false;
  }
  return NextResponse.json(
    { ok: true, deps: { mongo } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
