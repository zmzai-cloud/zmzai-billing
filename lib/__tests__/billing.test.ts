import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { ingestServiceKeys } from "@/config/env";
import { isAdminSecret, isServiceKey } from "@/lib/auth";
import { partitionEvents } from "@/lib/ingest";
import { resolveEntitlement, isSubscriptionActive } from "@/lib/entitlement";
import {
  computePaddleH1,
  mapPaddleEventToSubscription,
  parsePaddleSignature,
  verifyPaddleWebhook,
} from "@/lib/checkout";
import { summarizeUsage, totalsByProduct, type LedgerRow } from "@/lib/usage";

// 集中设置测试 env（避免每个用例重复）
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27017/test";
process.env.INGEST_SERVICE_KEYS ??= "relay-key-1,agent-key-2";
process.env.BILLING_ADMIN_SECRET ??= "admin-secret-for-tests-0123456789";
process.env.PADDLE_WEBHOOK_SECRET ??= "paddle-whsec-test";

describe("ingest 鉴权", () => {
  it("合法服务密钥通过（列表内任意一把）", () => {
    expect(isServiceKey("Bearer relay-key-1")).toBe(true);
    expect(isServiceKey("Bearer agent-key-2")).toBe(true);
    expect(ingestServiceKeys()).toEqual(["relay-key-1", "agent-key-2"]);
  });

  it("缺失 / 错误 / 前缀错误密钥 → false（对应 401/403）", () => {
    expect(isServiceKey(null)).toBe(false);
    expect(isServiceKey("Bearer wrong-key")).toBe(false);
    expect(isServiceKey("relay-key-1")).toBe(false);
    expect(isServiceKey("Basic relay-key-1")).toBe(false);
    expect(isServiceKey("Bearer relay-key-1 ")).toBe(true); // 尾部空格容忍
  });

  it("admin 密钥常量校验", () => {
    expect(isAdminSecret("admin-secret-for-tests-0123456789")).toBe(true);
    expect(isAdminSecret("wrong")).toBe(false);
    expect(isAdminSecret(null)).toBe(false);
  });
});

describe("partitionEvents", () => {
  const at = "2026-08-29T08:00:00.000Z";
  const usageEvent = {
    id: "evt-1",
    service: "relay",
    type: "usage.recorded",
    at,
    payload: { userId: "u1", product: "relay", metric: "tokens", amount: 100, costMicros: 5 },
  };
  const spanEvent = {
    id: "evt-2",
    traceId: "a".repeat(32),
    service: "agent",
    type: "span.closed",
    at,
    payload: {
      traceId: "a".repeat(32),
      spanId: "s1",
      service: "agent",
      op: "relay.call",
      durationMs: 100,
      status: "ok",
      startedAt: at,
    },
  };

  it("合法事件分流到 usage / span", () => {
    const out = partitionEvents([usageEvent, spanEvent]);
    expect(out.accepted).toBe(2);
    expect(out.rejected).toBe(0);
    expect(out.usageEvents).toHaveLength(1);
    expect(out.spanEvents).toHaveLength(1);
  });

  it("非法事件被剔除并给出原因，不影响合法事件", () => {
    const out = partitionEvents([usageEvent, { id: "bad" }, null]);
    expect(out.accepted).toBe(1);
    expect(out.rejected).toBe(2);
    expect(out.errors).toHaveLength(2);
  });

  it("非数组输入整体拒绝", () => {
    const out = partitionEvents({ nope: true });
    expect(out.accepted).toBe(0);
    expect(out.rejected).toBe(1);
    expect(out.errors[0]?.reason).toContain("数组");
  });

  it("拒绝未知 type / 非法 payload", () => {
    const out = partitionEvents([{ ...usageEvent, type: "usage.deleted" }]);
    expect(out.accepted).toBe(0);
    expect(out.rejected).toBe(1);
  });
});

describe("usage 聚合", () => {
  const rows: LedgerRow[] = [
    { product: "relay", metric: "tokens", amount: 1000, costMicros: 500, at: "2026-08-28T10:00:00Z" },
    { product: "relay", metric: "tokens", amount: 500, costMicros: 250, at: "2026-08-28T12:00:00Z" },
    { product: "agent", metric: "requests", amount: 3, costMicros: 0, at: "2026-08-28T09:00:00Z" },
    { product: "relay", metric: "tokens", amount: 2000, costMicros: 1000, at: "2026-08-29T01:00:00Z" },
    { product: "arena", metric: "backtests", amount: 1, at: "2026-08-29T02:00:00Z" },
  ];

  it("按天聚合数字正确", () => {
    const summary = summarizeUsage(rows, "day");
    const relay28 = summary.find((s) => s.product === "relay" && s.day === "2026-08-28");
    expect(relay28?.amount).toBe(1500);
    expect(relay28?.costMicros).toBe(750);
    const relay29 = summary.find((s) => s.product === "relay" && s.day === "2026-08-29");
    expect(relay29?.amount).toBe(2000);
  });

  it("按产品聚合数字正确", () => {
    const summary = summarizeUsage(rows, "product");
    const relay = summary.find((s) => s.product === "relay");
    expect(relay?.day).toBe("*");
    expect(relay?.amount).toBe(3500);
    expect(relay?.costMicros).toBe(1750);
  });

  it("totalsByProduct 汇总每个产品的各口径与金额", () => {
    const totals = totalsByProduct(rows);
    const relay = totals.find((t) => t.product === "relay");
    expect(relay?.tokens).toBe(3500);
    expect(relay?.costMicros).toBe(1750);
    const arena = totals.find((t) => t.product === "arena");
    expect(arena?.backtests).toBe(1);
    expect(arena?.costMicros).toBe(0);
  });

  it("costMicros 缺失按 0 计", () => {
    const totals = totalsByProduct([{ product: "x", metric: "requests", amount: 1, at: new Date() }]);
    expect(totals[0]?.costMicros).toBe(0);
  });
});

describe("entitlement 档位逻辑", () => {
  const now = new Date("2026-08-29T00:00:00Z");

  it("无订阅 → free / active=false", () => {
    const e = resolveEntitlement("u1", "arena", null, now);
    expect(e.tier).toBe("free");
    expect(e.active).toBe(false);
    expect(e.features).toEqual({});
  });

  it("active pro 未过期 → pro + 产品 features", () => {
    const e = resolveEntitlement(
      "u1",
      "arena",
      { tier: "pro", status: "active", expiresAt: "2026-09-15T00:00:00Z" },
      now,
    );
    expect(e.tier).toBe("pro");
    expect(e.active).toBe(true);
    expect(e.features.unlimitedBacktests).toBe(true);
    expect(e.features.maxSimDays).toBe(500);
  });

  it("过期 → free", () => {
    const e = resolveEntitlement(
      "u1",
      "arena",
      { tier: "pro", status: "active", expiresAt: "2026-08-01T00:00:00Z" },
      now,
    );
    expect(e.active).toBe(false);
    expect(e.tier).toBe("free");
  });

  it("无过期时间 = 长期有效（grant 通道）", () => {
    const e = resolveEntitlement("u1", "arena", { tier: "pro", status: "active", expiresAt: null }, now);
    expect(e.active).toBe(true);
    expect(e.expiresAt).toBeNull();
  });

  it("status 非 active → 失效", () => {
    expect(isSubscriptionActive({ tier: "pro", status: "canceled", expiresAt: "2027-01-01T00:00:00Z" }, now)).toBe(false);
    expect(isSubscriptionActive({ tier: "pro", status: "past_due", expiresAt: "2027-01-01T00:00:00Z" }, now)).toBe(false);
  });
});

describe("paddle webhook 验签", () => {
  const secret = process.env.PADDLE_WEBHOOK_SECRET!;
  const rawBody = JSON.stringify({
    event_type: "subscription_activated",
    data: {
      id: "sub_123",
      status: "active",
      custom_data: { userId: "u1", product: "arena" },
      current_billing_period: { ends_at: "2026-09-29T00:00:00Z" },
    },
  });

  function sign(body: string, ts: string) {
    return `ts=${ts};h1=${computePaddleH1(secret, ts, body)}`;
  }

  it("合法签名 + 新鲜时间戳 → 通过", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    expect(verifyPaddleWebhook(secret, rawBody, sign(rawBody, ts)).ok).toBe(true);
  });

  it("签名不匹配 → 403 语义（ok=false）", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const result = verifyPaddleWebhook(secret, rawBody, `ts=${ts};h1=${"0".repeat(64)}`);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("SIGNATURE_MISMATCH");
  });

  it("篡改 body → 失败", () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = sign(rawBody, ts);
    const tampered = rawBody.replace("u1", "attacker");
    expect(verifyPaddleWebhook(secret, tampered, sig).ok).toBe(false);
  });

  it("时间戳超出 5 分钟窗口 → 失败", () => {
    const oldTs = String(Math.floor(Date.now() / 1000) - 3600);
    expect(verifyPaddleWebhook(secret, rawBody, sign(rawBody, oldTs)).reason).toBe("TIMESTAMP_OUT_OF_WINDOW");
  });

  it("缺失 / 畸形签名头 → 失败", () => {
    expect(verifyPaddleWebhook(secret, rawBody, null).ok).toBe(false);
    expect(verifyPaddleWebhook(secret, rawBody, "ts=abc;h1=xyz").ok).toBe(false);
  });

  it("订阅事件映射出正确的订阅状态", () => {
    const sub = mapPaddleEventToSubscription(JSON.parse(rawBody));
    expect(sub).toMatchObject({
      userId: "u1",
      product: "arena",
      tier: "pro",
      status: "active",
      paddleSubscriptionId: "sub_123",
    });
    expect(sub?.expiresAt).not.toBeNull();
  });

  it("取消事件 → status canceled", () => {
    const canceled = JSON.parse(rawBody.replace("subscription_activated", "subscription_canceled"));
    const sub = mapPaddleEventToSubscription(canceled);
    expect(sub?.status).toBe("canceled");
  });

  it("缺 custom_data.userId → 返回 null（忽略）", () => {
    const noUser = JSON.parse(rawBody.replace('"userId":"u1",', ""));
    expect(mapPaddleEventToSubscription(noUser)).toBeNull();
  });

  it("parsePaddleSignature 畸形输入", () => {
    expect(parsePaddleSignature(null)).toBeNull();
    expect(parsePaddleSignature("garbage")).toBeNull();
  });
});
