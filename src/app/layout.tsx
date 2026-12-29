import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { SkipLink } from "@/components/SkipLink";
import ScrollProgress from "@/components/ScrollProgress";
import ScrollToTop from "@/components/ScrollToTop";
import ErrorBoundary from "@/components/ErrorBoundary";
import JsonLd from "@/components/JsonLd";
import { organizationSchema704 } from "@/lib/jsonLdSchemas";
import { Providers } from "@/components/Providers";
import { BfSaleBanner } from "@/components/BfSaleBanner";
import "./globals.css";

const inter = localFont({
  src: "../fonts/inter-latin-wght-normal.woff2",
  variable: "--font-body",
  weight: "100 900",
  style: "normal",
  display: "swap",
  preload: true,
});

const headingFont = localFont({
  src: "../fonts/inter-latin-wght-normal.woff2",
  variable: "--font-heading",
  weight: "100 900",
  style: "normal",
  display: "swap",
  preload: true,
});

export const metadata: Metadata = {
  metadataBase: new URL("https://704collective.com"),
  title: {
    default: "704 Collective",
    template: "%s | 704 Collective",
  },
  description:
    "Charlotte's social club and business membership community. Curated events, business networking, and real connections in the Queen City.",
  keywords: [
    "704 Collective",
    "Charlotte",
    "social club",
    "business membership",
    "Charlotte networking",
    "Charlotte social events",
    "Charlotte membership",
    "Queen City community",
  ],
  openGraph: {
    title: "704 Collective",
    description:
      "Charlotte's social club and business membership community. Curated events, business networking, and real connections in the Queen City.",
    url: "https://704collective.com",
    siteName: "704 Collective",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "704 Collective - Charlotte's Social & Business Club",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "704 Collective",
    description:
      "Charlotte's social club and business membership community. Curated events, business networking, and real connections in the Queen City.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  alternates: {
    canonical: "https://704collective.com",
  },
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  manifest: "/manifest.webmanifest",
  other: {
    "msapplication-TileColor": "#1A1A1A",
  },
};

// ── Viewport export (Next.js 14+ App Router standard) ─────────────────────────
// This is the correct way to set viewport in App Router.
// It generates <meta name="viewport"> automatically.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,       // Allow pinch zoom (accessibility)
  userScalable: true,    // Never disable user scaling
  themeColor: "#1A1A1A",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${headingFont.variable}`}>
      <head>
        <link rel="dns-prefetch" href="https://bnmtynevbuplqpuqvmna.supabase.co" />
        <link rel="preconnect" href="https://bnmtynevbuplqpuqvmna.supabase.co" crossOrigin="anonymous" />
        <JsonLd schema={organizationSchema704} />
      </head>
      <body>
        <SkipLink />
        <ErrorBoundary>
          <Providers>
            <BfSaleBanner />
            <ScrollProgress />
            {children}
            <ScrollToTop />
          </Providers>
        </ErrorBoundary>
      </body>
    </html>
  );
}