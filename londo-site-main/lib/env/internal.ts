// The legacy key supports coordinated upgrades of an existing bot and website.
export const botToSiteSecret = () => process.env.LONDO_BOT_TO_SITE_SECRET?.trim() || process.env.LONDO_BOT_API_SECRET?.trim();
export const siteToBotSecret = () => process.env.LONDO_SITE_TO_BOT_SECRET?.trim() || process.env.LONDO_BOT_API_SECRET?.trim();
export const accessSyncSecret = () => process.env.LONDO_ACCESS_SYNC_SECRET?.trim() || botToSiteSecret();
export function botBaseUrl() {
  const value = process.env.LONDO_BOT_INTERNAL_URL?.trim();
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.username || url.password) return undefined;
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    return url.protocol === "https:" || (local && url.protocol === "http:") ? url.origin : undefined;
  } catch { return undefined; }
}
