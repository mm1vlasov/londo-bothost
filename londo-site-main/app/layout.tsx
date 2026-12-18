import type { Metadata } from "next";
import "@fontsource-variable/inter/wght.css";
import "./globals.css";
import { ScrollTop } from "@/components/scroll-top";
import { SiteTheme } from "@/components/site-theme";
import { GuestLanding } from "@/components/guest-landing";
import { getCurrentUser } from "@/lib/auth/session";
import { headers } from "next/headers";

const guestPages = new Set(["/", "/about", "/apply", "/auth/error", "/account-banned", "/account-suspended"]);

export const metadata: Metadata = {
  title: "LONDO · FamQ на Majestic RP",
  description: "Сайт семьи LONDO на сервере Memphis в Majestic RP. Заявки на вступление, состав семьи и личный кабинет участника.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const user = await getCurrentUser();
  const currentPath = (await headers()).get("x-londo-current-path")?.split("?", 1)[0];
  const publicPage = guestPages.has(currentPath ?? "");

  return (
    <html lang="ru" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        <SiteTheme guest={!user}>{user || publicPage ? children : <GuestLanding />}</SiteTheme>
        <ScrollTop />
      </body>
    </html>
  );
}
