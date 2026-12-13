import { randomUUID } from "node:crypto";

import {
  SpanClosedEventSchema,
  UsageRecordedEventSchema,
  generateTraceId,
} from "@zmzai/contracts";
import type { SpanClosedEvent, UsageRecordedEvent } from "@zmzai/contracts";

export type IngestEvent = UsageRecordedEvent | SpanClosedEvent;

export interface IngestOutcome {
  accepted: number;
  rejected: number;
  usageEvents: UsageRecordedEvent[];
  spanEvents: SpanClosedEvent[];
  errors: Array<{ index: number; reason: string }>;
}

export const MAX_BATCH_SIZE = 100;

/**
 * 校验一批事件并按类型分流。纯函数，便于离线测试。
 * 未通过 schema 校验的事件被剔除（rejected），不影响合法事件入库。
 */
export function partitionEvents(raw: unknown): IngestOutcome {
  const outcome: IngestOutcome = {
    accepted: 0,
    rejected: 0,
    usageEvents: [],
    spanEvents: [],
    errors: [],
  };
  if (!Array.isArray(raw)) {
    outcome.errors.push({ index: -1, reason: "events 必须是数组" });
    outcome.rejected = 1;
    return outcome;
  }
  raw.forEach((item, index) => {
    const usage = UsageRecordedEventSchema.safeParse(item);
    if (usage.success) {
      outcome.usageEvents.push(usage.data);
      return;
    }
    const span = SpanClosedEventSchema.safeParse(item);
    if (span.success) {
      outcome.spanEvents.push(span.data);
      return;
    }
    const reason = usage.error.issues[0]?.message ?? span.error.issues[0]?.message ?? "schema 校验失败";
    outcome.errors.push({ index, reason });
  });
  outcome.accepted = outcome.usageEvents.length + outcome.spanEvents.length;
  outcome.rejected = raw.length - outcome.accepted;
  return outcome;
}

/** 规范化入库时间：事件时间缺失/非法时落到当前时间。 */
export function eventTime(at: string | undefined): Date {
  if (at) {
    const d = new Date(at);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

export function ensureTraceId(value: string | undefined | null): string {
  return value ?? generateTraceId();
}

export function newEventId(): string {
  return randomUUID();
}
