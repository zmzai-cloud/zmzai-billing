import { NextRequest, NextResponse } from "next/server";

import { isAdminSecret } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/admin/login {password} → 设置 httpOnly 管理_cookie。 */
export async function POST(req: NextRequest) {
  let body: { password?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ code: "INVALID_BODY" }, { status: 400 });
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (!isAdminSecret(password)) {
    return NextResponse.json({ code: "UNAUTHORIZED", error: "口令错误" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set("billing_admin", password, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 8,
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}
