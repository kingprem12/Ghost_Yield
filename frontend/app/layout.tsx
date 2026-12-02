import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";
// InterwovenKit renders inside its own shadow root and receives its CSS through injectStyles()
// in providers.tsx. Importing its styles.css globally would also apply its unlayered reset
// (margin/padding/button) to this page and override every Tailwind utility.
import { Providers } from "./providers";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

// One family; the width axis does the work a second typeface usually would:
// expanded for figures, normal for interface text, narrow for dense tables.
const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Ghost Yield",
  description:
    "A yield vault on an Initia minievm rollup. Rewards come from a funded reserve, and a scoped session key can compound for you.",
};

export const viewport: Viewport = {
  themeColor: "#eef1ec",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${archivo.variable} h-full antialiased`}>
      <body className="min-h-full">
        <TooltipProvider delayDuration={200}>
          <Providers>{children}</Providers>
          {/* Top-centre, under the 64px header: InterwovenKit's drawer keeps its Approve and Reject
              buttons at the bottom on every screen size, and a toast there would cover them. */}
          <Toaster position="top-center" offset={{ top: 76 }} mobileOffset={{ top: 72 }} />
        </TooltipProvider>
      </body>
    </html>
  );
}
