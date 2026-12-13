import { timingSafeEqual } from "node:crypto";

import { ingestServiceKeys } from "@/config/env";

/**
 * 服务间鉴权：Authorization: Bearer <key>，key 必须在 INGEST_SERVICE_KEYS 列表内。
 * 常量时间比较，支持「每站一把」的粒度（不做 key 归因，v1 无需求）。
 */
export function isServiceKey(authorization: string | null): boolean {
  if (!authorization?.startsWith("Bearer ")) return false;
  const provided = authorization.slice(7).trim();
  if (!provided) return false;
  const providedBuf = Buffer.from(provided);
  return ingestServiceKeys().some((secret) => {
    const expected = Buffer.from(secret);
    return expected.length === providedBuf.length && timingSafeEqual(expected, providedBuf);
  });
}

export function isAdminSecret(value: string | null | undefined): boolean {
  const secret = process.env.BILLING_ADMIN_SECRET?.trim();
  if (!secret || !value) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function requireServiceAuth(request: Request): Response | null {
  if (isServiceKey(request.headers.get("authorization"))) return null;
  return Response.json({ code: "UNAUTHORIZED", error: "缺少或无效的服务密钥" }, { status: 401 });
}

export function requireAdminAuth(request: Request): Response | null {
  const header = request.headers.get("x-admin-secret");
  if (isAdminSecret(header)) return null;
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(/(?:^|;\s*)billing_admin=([A-Za-z0-9]+)/);
  if (match && isAdminSecret(match[1])) return null;
  return Response.json({ code: "UNAUTHORIZED", error: "需要管理员权限" }, { status: 401 });
}

/** 管理页登录 cookie 值：直接存管理口令本身（httpOnly + 同源），常量时间校验在 requireAdminAuth。 */
export function adminCookieValue(): string {
  return process.env.BILLING_ADMIN_SECRET?.trim() ?? "";
}
