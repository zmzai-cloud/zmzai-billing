/**
 * 统一 entitlement 校验（纯逻辑 + Mongo 查询）。
 * tier: free | pro；active = pro 且未过期。
 * features 按产品线给出权益快照（对齐 arena 的 maxSimDays 等语义，供各站调用）。
 */

export type Tier = "free" | "pro";

export interface SubscriptionLike {
  tier: Tier;
  status: "active" | "canceled" | "past_due" | "paused";
  expiresAt?: Date | string | null;
}

export interface Entitlement {
  userId: string;
  product: string;
  tier: Tier;
  active: boolean;
  features: Record<string, number | boolean | string>;
  source?: "paddle" | "grant";
  expiresAt?: string | null;
}

const PRO_FEATURES: Record<string, Record<string, number | boolean | string>> = {
  arena: { unlimitedBacktests: true, maxSimDays: 500, privateListings: true, reportExport: true },
  relay: { priorityQueue: true },
  agent: {},
  memory: {},
  sandbox: {},
};

export function isSubscriptionActive(sub: SubscriptionLike, now: Date = new Date()): boolean {
  if (sub.tier !== "pro") return false;
  if (sub.status !== "active") return false;
  if (!sub.expiresAt) return true; // 无过期时间 = 长期有效（grant 可指定 null）
  const expires = typeof sub.expiresAt === "string" ? new Date(sub.expiresAt) : sub.expiresAt;
  return expires.getTime() > now.getTime();
}

export function resolveEntitlement(userId: string, product: string, sub: SubscriptionLike | null, now: Date = new Date()): Entitlement {
  if (sub && isSubscriptionActive(sub, now)) {
    return {
      userId,
      product,
      tier: "pro",
      active: true,
      features: PRO_FEATURES[product] ?? {},
      source: "source" in sub ? (sub as { source?: "paddle" | "grant" }).source : undefined,
      expiresAt: sub.expiresAt
        ? (typeof sub.expiresAt === "string" ? sub.expiresAt : sub.expiresAt.toISOString())
        : null,
    };
  }
  return { userId, product, tier: "free", active: false, features: {} };
}

/** grant 发放的到期时间：null = 长期有效，否则 N 天后。 */
export function grantExpiry(days: number | null): Date | null {
  if (days === null) return null;
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}
