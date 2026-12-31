import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Resort stays",
  description: "Discover a more considered stay.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
