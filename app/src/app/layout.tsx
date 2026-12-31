import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PhotoManager",
  description: "自宅LAN・外付けHDD完結型の家族向け写真バックアップ＆管理システム",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
