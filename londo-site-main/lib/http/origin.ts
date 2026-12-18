const localHostHeader = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i;
const localBindAddresses = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "[::]"]);

export function configuredPublicOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return new URL(configured).origin;
  const url = new URL(request.url);
  const host = request.headers.get("host");
  // The standalone server uses its bind address in request.url. A local browser sends
  // the actual loopback hostname and public port in Host, including for port mappings.
  if (url.protocol === "http:" && localBindAddresses.has(url.hostname) && host && localHostHeader.test(host)) {
    return new URL("http://" + host).origin;
  }
  return url.origin;
}

export function sameSiteOrigin(request: Request): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  try {
    return !!origin && origin === configuredPublicOrigin(request);
  } catch {
    return false;
  }
}
