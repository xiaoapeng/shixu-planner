import "./globals.css";
import "./mobile.css";
import "./hierarchy.css";
export const metadata = {
  title: "时序 · 项目与人力规划",
  description: "在一条时间轴上规划项目特性、里程碑与团队人力。",
  icons: { icon: "/favicon.svg" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
