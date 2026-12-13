"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function AdminLoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      router.push("/admin/usage");
      router.refresh();
    } else {
      setError("口令错误");
    }
  }

  return (
    <main style={{ maxWidth: 320, margin: "120px auto", padding: "0 24px" }}>
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>billing 管理登录</h1>
      <form onSubmit={submit} style={{ display: "grid", gap: 12, marginTop: 20 }}>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="BILLING_ADMIN_SECRET"
          style={{ padding: "8px 10px", border: "1px solid #d4d6db", borderRadius: 4, fontSize: 14 }}
        />
        {error && <p style={{ color: "#a83232", fontSize: 13, margin: 0 }}>{error}</p>}
        <button type="submit" style={{ padding: "8px 10px", background: "#16181c", color: "#fff", border: 0, borderRadius: 4, cursor: "pointer" }}>
          登录
        </button>
      </form>
    </main>
  );
}
