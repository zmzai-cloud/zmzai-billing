/**
 * 成本可见聚合（纯函数）：从账本原始行按 product / day / metric 分组求和。
 * v1 规模下内存分组足够（单用户/单日事件量级 < 1e4）；后续量大再换 Mongo aggregation。
 */

export interface LedgerRow {
  product: string;
  metric: string;
  amount: number;
  costMicros?: number | null;
  at: Date | string;
}

export interface UsageSummaryRow {
  product: string;
  day: string; // YYYY-MM-DD（UTC）
  metric: string;
  amount: number;
  costMicros: number;
}

export function dayKey(at: Date | string): string {
  const d = typeof at === "string" ? new Date(at) : at;
  return d.toISOString().slice(0, 10);
}

export function summarizeUsage(rows: LedgerRow[], groupBy: "product" | "day"): UsageSummaryRow[] {
  const buckets = new Map<string, UsageSummaryRow>();
  for (const row of rows) {
    const day = dayKey(row.at);
    const key = groupBy === "day"
      ? `${day}|${row.product}|${row.metric}`
      : `${row.product}|*|${row.metric}`;
    const current = buckets.get(key) ?? {
      product: row.product,
      day: groupBy === "day" ? day : "*",
      metric: row.metric,
      amount: 0,
      costMicros: 0,
    };
    current.amount += row.amount;
    current.costMicros += row.costMicros ?? 0;
    buckets.set(key, current);
  }
  const list = [...buckets.values()];
  list.sort((a, b) =>
    a.day === b.day
      ? a.product === b.product
        ? a.metric.localeCompare(b.metric)
        : a.product.localeCompare(b.product)
      : a.day < b.day ? 1 : -1,
  );
  return list;
}

/** 聚合成前端友好的「每个产品烧了多少」视图。 */
export interface ProductTotals {
  product: string;
  tokens: number;
  requests: number;
  backtests: number;
  recalls: number;
  costMicros: number;
}

export function totalsByProduct(rows: LedgerRow[]): ProductTotals[] {
  const map = new Map<string, ProductTotals>();
  for (const row of rows) {
    const item = map.get(row.product) ?? {
      product: row.product, tokens: 0, requests: 0, backtests: 0, recalls: 0, costMicros: 0,
    };
    if (row.metric in item && typeof (item as Record<string, unknown>)[row.metric] === "number") {
      (item as unknown as Record<string, number>)[row.metric] += row.amount;
    }
    item.costMicros += row.costMicros ?? 0;
    map.set(row.product, item);
  }
  return [...map.values()].sort((a, b) => a.product.localeCompare(b.product));
}
