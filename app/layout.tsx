export const metadata = {
  title: "zmzai billing",
  description: "zmzai 计量·计费中台",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, background: "#ffffff", color: "#16181c", fontFamily: "MiSans, -apple-system, PingFang SC, sans-serif" }}>
        {children}
      </body>
    </html>
  );
}
