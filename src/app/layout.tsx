import type { Metadata, Viewport } from "next";
import Script from "next/script";
import PwaRegister from "@/components/PwaRegister";
import "./globals.css";

export const metadata: Metadata = {
  title: "InstaPulse Studio — Creator Reels & Growth OS",
  description:
    "Official Meta Instagram Graph API analytics, AI storytelling studio, automated FFmpeg Reels editing, SEO optimization, and approval-gated publishing.",
  manifest: "/manifest.webmanifest",
  applicationName: "InstaPulse Studio",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "InstaPulse",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#09090b",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#09090B] text-zinc-100 antialiased selection:bg-rose-500/30 selection:text-white">
        <Script id="instapulse-sw-register" strategy="beforeInteractive">
          {`if (typeof window !== 'undefined' && 'serviceWorker' in navigator) { window.addEventListener('load', function() { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function(){}); }); }`}
        </Script>
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
