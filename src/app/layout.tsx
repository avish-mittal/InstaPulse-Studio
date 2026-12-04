import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "InstaPulse Studio — Creator Reels & Growth OS",
  description:
    "Official Meta Instagram Graph API analytics, AI storytelling studio, automated FFmpeg Reels editing, SEO optimization, and approval-gated publishing.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#09090B] text-zinc-100 antialiased selection:bg-rose-500/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
