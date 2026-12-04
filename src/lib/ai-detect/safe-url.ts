import { isIP } from "net";

/**
 * Reject private/loopback/link-local destinations for optional AI detect calls.
 */
export function isSafeExternalHttpsUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;

  const host = url.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) {
    return false;
  }
  if (host.endsWith(".local") || host.endsWith(".internal")) return false;

  const ipVersion = isIP(host);
  if (ipVersion) {
    return !isPrivateIp(host, ipVersion);
  }

  // Block obvious metadata / internal DNS names.
  if (
    host === "metadata.google.internal" ||
    host.endsWith(".svc") ||
    host.endsWith(".cluster.local")
  ) {
    return false;
  }

  return true;
}

function isPrivateIp(host: string, version: number): boolean {
  if (version === 4) {
    const parts = host.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }

  const h = host.toLowerCase();
  if (h === "::1") return true;
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // ULA
  if (h.startsWith("fe80")) return true; // link-local
  return false;
}
