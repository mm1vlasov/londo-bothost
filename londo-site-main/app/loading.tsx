import Image from "next/image";
export default function Loading() {
  return (
    <main className="londo-loading" role="status" aria-live="polite" aria-label="Загрузка сайта">
      <span className="ld-orbit"><Image src="/branding/londo-logo.png" alt="" width={64} height={64} /></span>
      <span className="londo-loading-mark">LONDO</span>
      <span className="londo-loading-caption">Загрузка…</span>
    </main>
  );
}
