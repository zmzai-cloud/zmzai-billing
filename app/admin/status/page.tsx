import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { isAdminSecret } from "@/lib/auth";
import { connectBillingDb, TraceSpanModel, UsageLedgerModel } from "@/providers/mongodb";

export const dynamic = "force-dynamic";

const cellStyle = { padding: "6px 10px", borderBottom: "1px solid #ececee", textAlign: "left" as const, fontSize: 13 };

export default async function AdminStatusPage() {
  const cookie = (await cookies()).get("billing_admin")?.value;
  if (!isAdminSecret(cookie)) redirect("/admin/login");

  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);

  await connectBillingDb();
  const [usageToday, spansToday, recentErrors] = await Promise.all([
    UsageLedgerModel.countDocuments({ at: { $gte: dayStart } }),
    TraceSpanModel.countDocuments({ at: { $gte: dayStart } }),
    TraceSpanModel.find({ status: "error" }).sort({ at: -1 }).limit(10).lean(),
  ]);

  return (
    <main style={{ maxWidth: 860, margin: "48px auto", padding: "0 24px" }}>
      <h1 style={{ fontSize: 20, fontWeight: 600 }}>ingest 运行状态</h1>
      <div style={{ display: "flex", gap: 32, marginTop: 20 }}>
        <div>
          <p style={{ fontSize: 32, fontWeight: 600, margin: 0 }}>{usageToday.toLocaleString()}</p>
          <p style={{ color: "#6c6f78", fontSize: 13, margin: "4px 0 0" }}>今日 usage 事件</p>
        </div>
        <div>
          <p style={{ fontSize: 32, fontWeight: 600, margin: 0 }}>{spansToday.toLocaleString()}</p>
          <p style={{ color: "#6c6f78", fontSize: 13, margin: "4px 0 0" }}>今日 span 事件</p>
        </div>
      </div>

      <h2 style={{ fontSize: 15, marginTop: 32 }}>最近 error span（≤10）</h2>
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 8 }}>
        <thead>
          <tr>
            {["traceId", "service", "op", "耗时", "开始时间"].map((h) => (
              <th key={h} style={{ ...cellStyle, fontWeight: 600, background: "#f6f6f7" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {recentErrors.map((s) => (
            <tr key={s.eventId}>
              <td style={{ ...cellStyle, fontFamily: "monospace" }}>{s.traceId.slice(0, 16)}…</td>
              <td style={cellStyle}>{s.service}</td>
              <td style={cellStyle}>{s.op}</td>
              <td style={cellStyle}>{s.durationMs} ms</td>
              <td style={cellStyle}>{s.startedAt.toISOString()}</td>
            </tr>
          ))}
          {recentErrors.length === 0 && (
            <tr><td style={cellStyle} colSpan={5}>没有 error span</td></tr>
          )}
        </tbody>
      </table>
      <p style={{ marginTop: 32, fontSize: 13 }}>
        <a href="/admin/usage" style={{ color: "#16181c" }}>← 成本可见</a>
      </p>
    </main>
  );
}
