import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { isAdminSecret } from "@/lib/auth";
import { connectBillingDb, UsageLedgerModel } from "@/providers/mongodb";
import { summarizeUsage, totalsByProduct, type LedgerRow } from "@/lib/usage";

export const dynamic = "force-dynamic";

const cellStyle = { padding: "6px 10px", borderBottom: "1px solid #ececee", textAlign: "left" as const, fontSize: 13 };

export default async function AdminUsagePage() {
  const cookie = (await cookies()).get("billing_admin")?.value;
  if (!isAdminSecret(cookie)) redirect("/admin/login");

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  await connectBillingDb();
  const docs = await UsageLedgerModel.find({ at: { $gte: since } }).lean();
  const rows: LedgerRow[] = docs.map((d) => ({
    product: d.product,
    metric: d.metric,
    amount: d.amount,
    costMicros: d.costMicros ?? null,
    at: d.at instanceof Date ? d.at : new Date(d.at),
  }));
  const totals = totalsByProduct(rows);
  const daily = summarizeUsage(rows, "day").slice(0, 50);

  // 1,000,000 micros = ¥8.00（沿用 relay 口径）
  const yuan = (micros: number) => `¥${((micros / 1_000_000) * 8).toFixed(4)}`;

  return (
    <main style={{ maxWidth: 860, margin: "48px auto", padding: "0 24px" }}>
      <h1 style={{ fontSize: 20, fontWeight: 600 }}>成本可见 · 近 30 天</h1>
      <p style={{ color: "#6c6f78", fontSize: 13 }}>
        共 {rows.length} 条 usage 事件 · 金额口径 1,000,000 micros = ¥8.00
      </p>

      <h2 style={{ fontSize: 15, marginTop: 28 }}>按产品</h2>
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 8 }}>
        <thead>
          <tr>
            {["产品", "tokens", "requests", "backtests", "recalls", "金额"].map((h) => (
              <th key={h} style={{ ...cellStyle, fontWeight: 600, background: "#f6f6f7" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {totals.map((t) => (
            <tr key={t.product}>
              <td style={cellStyle}>{t.product}</td>
              <td style={cellStyle}>{t.tokens.toLocaleString()}</td>
              <td style={cellStyle}>{t.requests.toLocaleString()}</td>
              <td style={cellStyle}>{t.backtests.toLocaleString()}</td>
              <td style={cellStyle}>{t.recalls.toLocaleString()}</td>
              <td style={cellStyle}>{yuan(t.costMicros)}</td>
            </tr>
          ))}
          {totals.length === 0 && (
            <tr><td style={cellStyle} colSpan={6}>暂无数据（等待各站埋点推送）</td></tr>
          )}
        </tbody>
      </table>

      <h2 style={{ fontSize: 15, marginTop: 28 }}>按天（最近 50 组）</h2>
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 8 }}>
        <thead>
          <tr>
            {["日期", "产品", "口径", "总量", "金额"].map((h) => (
              <th key={h} style={{ ...cellStyle, fontWeight: 600, background: "#f6f6f7" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {daily.map((r) => (
            <tr key={`${r.day}-${r.product}-${r.metric}`}>
              <td style={cellStyle}>{r.day}</td>
              <td style={cellStyle}>{r.product}</td>
              <td style={cellStyle}>{r.metric}</td>
              <td style={cellStyle}>{r.amount.toLocaleString()}</td>
              <td style={cellStyle}>{yuan(r.costMicros)}</td>
            </tr>
          ))}
          {daily.length === 0 && (
            <tr><td style={cellStyle} colSpan={5}>暂无数据</td></tr>
          )}
        </tbody>
      </table>
      <p style={{ marginTop: 32, fontSize: 13 }}>
        <a href="/admin/status" style={{ color: "#16181c" }}>→ 今日事件量 / 最近错误</a>
      </p>
    </main>
  );
}
