import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "QuranHub Portal — Student & Teacher Portal",
  description:
    "QuranHub Online Quran Academy portal: student progress, teacher classes, live classroom and monthly progress reports.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
