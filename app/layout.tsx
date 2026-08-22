import type { Metadata } from "next";
import "./globals.css";
import { ConvexClientProvider } from "./ConvexClientProvider";
import { AuthGate } from "@/components/AuthGate";

export const metadata: Metadata = {
  title: "Rally",
  description: "Turn a want into a real activity.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ConvexClientProvider>
          <AuthGate>{children}</AuthGate>
        </ConvexClientProvider>
      </body>
    </html>
  );
}
