# zmzai-billing

zmzai 计量·计费中台（独立 Next.js 服务，端口 3005）。

## 职责与边界

**做**：
1. 收事件：`POST /api/v1/ingest`（usage.recorded / span.closed，service-key 鉴权，批量 ≤100）
2. 聚合查询：usage 账本、成本可见（`GET /api/v1/usage/summary`）、trace 最小查询（`GET /api/v1/traces/:traceId`）
3. entitlement + 支付网关：统一权益校验、CheckoutProvider 接口 + Paddle 适配器、admin grant 白名单发放

**不做**：
- 不动 relay 的扣费/钱包逻辑（relay 仍是计费权威，只向这里发事件）
- 不做通知中枢（workos 收件箱另有规划）
- v1 不做事件持久化队列（ingest 失败即返回 503，调用方静默丢弃）

## 存储

MongoDB（复用主 Atlas）：
- `usage_ledger`：usage 事件账本（持久保留）
- `traces`：span 事件（TTL 30 天）
- `subscriptions`：Paddle webhook + admin grant 写入的订阅状态
- `ingest_stats`：失败计数（预留）

## 目录

```
config/env.ts          zod env 校验
providers/mongodb.ts   连接 + 模型 + TTL 索引
lib/auth.ts            服务密钥 / 管理员鉴权（常量时间比较）
lib/ingest.ts          事件校验分流（纯函数）
lib/usage.ts           成本聚合（纯函数）
lib/entitlement.ts     档位逻辑（纯函数 + 查询）
lib/checkout.ts        CheckoutProvider + Paddle 适配器 + webhook 验签
app/api/v1/*           API 路由
app/admin/*            管理页（usage / status / login）
```

## 本地运行

```bash
pnpm install
cp .env.example .env.local   # 填 MONGODB_URI / INGEST_SERVICE_KEYS / BILLING_ADMIN_SECRET
pnpm dev                      # http://localhost:3005
pnpm typecheck && pnpm test
```

## API 一览（curl 示例）

```bash
# 收事件（批量）
curl -X POST http://localhost:3005/api/v1/ingest \
  -H "Authorization: Bearer relay-key-xxx" -H "content-type: application/json" \
  -d '{"events":[{"id":"...","service":"relay","type":"usage.recorded","at":"2026-08-29T08:00:00Z",
        "payload":{"userId":"u1","product":"relay","metric":"tokens","amount":1234,"costMicros":500}}]}'

# 成本可见（管理员）
curl "http://localhost:3005/api/v1/usage/summary?userId=u1&from=2026-08-01&groupBy=product" \
  -H "x-admin-secret: $BILLING_ADMIN_SECRET"

# trace 查询
curl "http://localhost:3005/api/v1/traces/<traceId>" -H "x-admin-secret: $BILLING_ADMIN_SECRET"

# entitlement（各站配额检查调用）
curl "http://localhost:3005/api/v1/entitlement?userId=u1&product=arena" \
  -H "Authorization: Bearer arena-key-xxx"

# grant（PADDLE 未配置时的唯一开通通道；days=0 回收）
curl "http://localhost:3005/api/v1/admin/grant?userId=u1&product=arena&days=30" \
  -H "x-admin-secret: $BILLING_ADMIN_SECRET"

# checkout（无 PADDLE env 时返回 503 NOT_CONFIGURED）
curl -X POST http://localhost:3005/api/v1/checkout -H "x-admin-secret: $BILLING_ADMIN_SECRET" \
  -H "content-type: application/json" -d '{"userId":"u1","product":"arena"}'
```

## 金额口径

整数 micros，沿用 relay 约定：**1,000,000 micros = ¥8.00**。

## Paddle 说明

- webhook 验签采用 **Paddle Billing HMAC-SHA256**（`Paddle-Signature: ts=..;h1=..`，签名载荷 `ts:rawBody`，5 分钟时间窗）。Adapter 接口隔离在 `lib/checkout.ts`，换网关只动这个文件。
- 账号未开通前，`/api/v1/checkout` 返回 503 `NOT_CONFIGURED`，`/api/v1/admin/grant` 是唯一开通通道。

## 部署

- 端口 3005；`deploy-targets.sh` 注册 `billing|zmzai-billing|3005|b.zmzai.cloud`（内部服务，Caddy 反代视需要）。
- 生产 env：服务器 `envget billing` 下发 `/opt/zmzai/envs/billing/.env.production`（先在服务器创建该文件）。
- CI：复制 relay 的 `.github/workflows/deploy.yml` 改 `APP_NAME=billing`。
