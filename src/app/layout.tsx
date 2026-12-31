import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "BakBak.ai — AI Event Invitation & RSVP Platform",
  description: "B2C AI-powered event invitation and RSVP telephony platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-neutral-950 antialiased dark:bg-neutral-950 dark:text-neutral-50">
        {children}
      </body>
    </html>
  );
}
