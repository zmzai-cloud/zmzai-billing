import mongoose, { Schema, type Model } from "mongoose";

/**
 * 存储（v1）：
 * - usage_ledger：usage.recorded 事件账本（持久保留，成本可见的数据源）
 * - traces：span.closed 事件（TTL 30 天）
 * - subscriptions：Paddle webhook 写入的订阅状态 + admin grant 发放的权益
 * - ingest_stats：接收失败的粗粒度计数（v1 不做持久化队列，失败即弃 + 计数）
 */

const UsageLedgerSchema = new Schema(
  {
    eventId: { type: String, required: true, index: true },
    traceId: { type: String, index: true },
    service: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    product: { type: String, required: true, index: true },
    metric: { type: String, required: true, index: true },
    amount: { type: Number, required: true },
    costMicros: { type: Number },
    meta: { type: Schema.Types.Mixed },
    actorId: { type: String },
    at: { type: Date, required: true, index: true },
  },
  { collection: "usage_ledger" },
);

UsageLedgerSchema.index({ userId: 1, at: -1 });
UsageLedgerSchema.index({ product: 1, at: -1 });

const TraceSpanSchema = new Schema(
  {
    eventId: { type: String, required: true, index: true },
    traceId: { type: String, required: true, index: true },
    spanId: { type: String, required: true },
    parentSpanId: { type: String },
    service: { type: String, required: true },
    op: { type: String, required: true },
    durationMs: { type: Number, required: true },
    tokens: { type: Number },
    costMicros: { type: Number },
    status: { type: String, required: true },
    startedAt: { type: Date, required: true },
    at: { type: Date, required: true },
  },
  { collection: "traces" },
);

TraceSpanSchema.index({ traceId: 1, startedAt: 1 });
TraceSpanSchema.index({ startedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

const SubscriptionSchema = new Schema(
  {
    userId: { type: String, required: true },
    product: { type: String, required: true },
    tier: { type: String, enum: ["free", "pro"], required: true },
    status: { type: String, enum: ["active", "canceled", "past_due", "paused"], required: true },
    source: { type: String, enum: ["paddle", "grant"], required: true },
    expiresAt: { type: Date },
    paddleSubscriptionId: { type: String, index: true },
    paddlePriceId: { type: String },
    updatedAt: { type: Date, required: true },
  },
  { collection: "subscriptions" },
);

SubscriptionSchema.index({ userId: 1, product: 1 }, { unique: true });

const IngestStatSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    rejected: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    updatedAt: { type: Date, required: true },
  },
  { collection: "ingest_stats" },
);

function getModel<T>(name: string, schema: Schema): Model<T> {
  return (mongoose.models[name] as Model<T>) ?? mongoose.model<T>(name, schema);
}

export const UsageLedgerModel = getModel<IUsageLedger>("UsageLedger", UsageLedgerSchema);
export const TraceSpanModel = getModel<ITraceSpan>("TraceSpan", TraceSpanSchema);
export const SubscriptionModel = getModel<ISubscription>("Subscription", SubscriptionSchema);
export const IngestStatModel = getModel<IIngestStat>("IngestStat", IngestStatSchema);

let connecting: Promise<typeof mongoose> | null = null;

export async function connectBillingDb(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  connecting ??= mongoose
    .connect(process.env.MONGODB_URI ?? "", { dbName: process.env.MONGODB_DB || undefined })
    .then(async (conn) => {
      // 生产环境（pm2 单实例）启动时确保 TTL / 唯一索引存在。
      await Promise.all([
        TraceSpanModel.syncIndexes(),
        SubscriptionModel.syncIndexes(),
        UsageLedgerModel.syncIndexes(),
      ]);
      return conn;
    })
    .catch((err) => {
      connecting = null;
      throw err;
    });
  return connecting;
}

export interface IUsageLedger {
  eventId: string;
  traceId?: string;
  service: string;
  userId: string;
  product: string;
  metric: string;
  amount: number;
  costMicros?: number;
  meta?: Record<string, unknown>;
  actorId?: string | null;
  at: Date;
}

export interface ITraceSpan {
  eventId: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  service: string;
  op: string;
  durationMs: number;
  tokens?: number;
  costMicros?: number;
  status: string;
  startedAt: Date;
  at: Date;
}

export interface ISubscription {
  userId: string;
  product: string;
  tier: "free" | "pro";
  status: "active" | "canceled" | "past_due" | "paused";
  source: "paddle" | "grant";
  expiresAt?: Date | null;
  paddleSubscriptionId?: string;
  paddlePriceId?: string;
  updatedAt: Date;
}

export interface IIngestStat {
  key: string;
  rejected: number;
  failed: number;
  updatedAt: Date;
}
