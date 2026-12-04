import type { Metadata } from "next";
import { Titillium_Web } from "next/font/google";
import "./globals.css";

const titillium = Titillium_Web({
  weight: ["400", "600", "700", "900"],
  subsets: ["latin"],
  variable: "--font-f1",
});

export const metadata: Metadata = {
  title: "F1 Lights Out · Pura Vida Arcade",
  description: "Reaction-start F1 on Stellar Testnet — five lights, launch, drag to the line.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${titillium.variable} antialiased`}>{children}</body>
    </html>
  );
}
