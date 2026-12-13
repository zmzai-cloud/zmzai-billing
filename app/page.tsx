export default function Home() {
  return (
    <main style={{ maxWidth: 640, margin: "80px auto", padding: "0 24px" }}>
      <h1 style={{ fontSize: 22, fontWeight: 600 }}>zmzai-billing</h1>
      <p style={{ color: "#44474e", lineHeight: 1.8, marginTop: 16 }}>
        计量·计费中台：usage 事件账本（<code>POST /api/v1/ingest</code>）、成本可见（
        <code>GET /api/v1/usage/summary</code>）、统一 entitlement 校验与支付网关。
        内部服务，管理入口在 <a href="/admin/usage" style={{ color: "#16181c" }}>/admin</a>。
      </p>
    </main>
  );
}
