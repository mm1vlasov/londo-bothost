import Image from "next/image";
import { DiscordLoginButton } from "@/components/discord-login-button";

function SocialIcon({ kind }: { kind: "telegram" | "discord" }) {
  if (kind === "telegram") {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.8 4.4 18.5 20c-.2 1.1-.8 1.4-1.7.9l-4.7-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.8 8.7-7.9c.4-.4-.1-.6-.6-.2L6.5 14.1l-4.6-1.4c-1-.3-1-1 .2-1.5L20 4.1c.8-.3 1.6.2 1.8.3Z" /></svg>;
  }

  return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.5 5.1A16.4 16.4 0 0 0 15.4 4l-.5 1a15 15 0 0 0-5.8 0l-.5-1a16.4 16.4 0 0 0-4.1 1.1C1.9 8.5 1.2 11.8 1.5 15a16.5 16.5 0 0 0 5 2.5l1.2-1.7a9.6 9.6 0 0 1-1.9-.9l.5-.4c3.7 1.7 7.7 1.7 11.3 0l.5.4c-.6.4-1.3.7-1.9.9l1.2 1.7a16.5 16.5 0 0 0 5-2.5c.4-3.7-.6-7-2.9-9.9ZM8.5 14.1c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Zm7 0c-1.1 0-2-1-2-2.2s.9-2.2 2-2.2 2 1 2 2.2-.9 2.2-2 2.2Z" /></svg>;
}

export function GuestLanding() {
  return (
    <div className="ld-guest-landing-page">
      <header className="ld-guest-landing-header">
        <div className="ld-guest-landing-headerInner">
          <div className="ld-guest-landing-brand" aria-label="LONDO">
            <Image src="/branding/londo-logo.png" alt="" width={36} height={36} priority />
            <span>LONDO</span>
          </div>
          <a className="ld-guest-landing-about" href="/about">О семье <span aria-hidden="true">↗</span></a>
        </div>
      </header>

      <main className="ld-guest-landing-hero">
        <div className="ld-guest-landing-copy">
          <p className="ld-guest-landing-eyebrow">Majestic RP · Memphis</p>
          <h1>Семья <span>LONDO</span></h1>
          <p className="ld-guest-landing-description">
            Играем в госструктурах на Memphis. Помогаем новичкам освоиться, проводим совместные мероприятия и розыгрыши.
          </p>
          <div className="ld-guest-actions"><DiscordLoginButton className="ld-guest-landing-mainLogin" /><a href="/api/auth/discord?next=/apply">Подать заявку <span aria-hidden="true">↗</span></a></div>
          <p className="ld-guest-landing-note">Для входа и подачи заявки понадобится аккаунт Discord.</p>
          <nav className="ld-guest-landing-socialLinks" aria-label="О семье и её каналы">
            <a href="https://t.me/londofam" target="_blank" rel="noreferrer" aria-label="LONDO в Telegram">
              <SocialIcon kind="telegram" />
              <span>Telegram</span>
            </a>
            <a href="https://discord.gg/londo" target="_blank" rel="noreferrer" aria-label="LONDO в Discord">
              <SocialIcon kind="discord" />
              <span>Discord</span>
            </a>
          </nav>
        </div>
        <div className="ld-guest-landing-visual" aria-hidden="true">
          <Image
            src="/branding/londo-logo.png"
            alt=""
            fill
            priority
            sizes="(max-width: 700px) 80vw, 520px"
            className="ld-guest-landing-heroImage"
          />
        </div>
      </main>
    </div>
  );
}
