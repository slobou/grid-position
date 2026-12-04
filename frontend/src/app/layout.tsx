import type { Metadata } from "next";
import { Titillium_Web } from "next/font/google";
import "./globals.css";

const titillium = Titillium_Web({
  weight: ["400", "600", "700", "900"],
  style: ["normal", "italic"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-f1",
  // Kill the metric-adjusted serif fallback (reads as Times until/unless the woff2 wins).
  adjustFontFallback: false,
  fallback: ["Arial Narrow", "Segoe UI", "Helvetica Neue", "Helvetica", "Arial", "sans-serif"],
});

export const metadata: Metadata = {
  title: "F1 Lights Out · Pura Vida Arcade",
  description: "Reaction-start F1 on Stellar Testnet — five lights, launch, drag to the line.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${titillium.variable} ${titillium.className} antialiased`}>{children}</body>
    </html>
  );
}
