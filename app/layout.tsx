import type { Metadata, Viewport } from "next";
import {
  Noto_Sans,
  Noto_Sans_Devanagari,
  Noto_Serif,
  Noto_Serif_Devanagari,
} from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { brand, cssVariables } from "@/lib/brand";
import "./globals.css";

const notoSans = Noto_Sans({
  subsets: ["latin"],
  variable: "--font-noto-sans",
  display: "swap",
});
// Devanagari faces load only when a page actually shows Hindi text.
const notoSansDeva = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  variable: "--font-noto-sans-deva",
  display: "swap",
  preload: false,
});
const notoSerif = Noto_Serif({
  subsets: ["latin"],
  variable: "--font-noto-serif",
  display: "swap",
});
const notoSerifDeva = Noto_Serif_Devanagari({
  subsets: ["devanagari"],
  variable: "--font-noto-serif-deva",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: brand.shortName,
  description: `${brand.name}: a record book for the group's savings fund.`,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: brand.colors.bg,
};

const fontClasses = [
  notoSans.variable,
  notoSansDeva.variable,
  notoSerif.variable,
  notoSerifDeva.variable,
].join(" ");

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={fontClasses}>
      <head>
        {/* Static, generated from lib/brand.ts; contains no user data. */}
        <style dangerouslySetInnerHTML={{ __html: cssVariables() }} />
      </head>
      <body className="flex min-h-dvh flex-col bg-page text-ink antialiased">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
