import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { GeistSerifRegular } from "geist/font/serif/regular";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

// Geist Sans: body and UI text (`--font-sans`).
// Geist Mono: mono accents such as code chips and KPI numbers (`--font-mono`).
// Geist Serif: headings and subheadings (`--font-display` for page H1s,
// `--font-heading` for section, card and dialog titles). It ships one weight
// (400), so headings stay at the normal weight rather than a faux bold.

export const metadata: Metadata = {
  title: "Website improvement agent",
  description:
    "Built for one page on sarvam.ai, the Lead Qualification use case under Voice Agents. The agent runs a messaging teardown of that page against buyer research, rewrites it, checks every claim, and tests the new version against the current one.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable} ${GeistSerifRegular.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          forcedTheme="light"
          enableSystem={false}
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
