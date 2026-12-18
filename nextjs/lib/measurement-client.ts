export function technicalIp(value: string | undefined): string | undefined {
  const ip = (value ?? "").trim();
  if (!ip || ip.toLowerCase() === "unknown" || ip.length > 64) return undefined;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    return ip.split(".").every((part) => Number(part) <= 255) ? ip : undefined;
  }
  if (ip.includes(":") && /^[0-9a-f:.]+$/i.test(ip)) return ip;
  return undefined;
}

export function technicalUserAgent(value: string | undefined): string | undefined {
  // Drop ASCII controls. Stop before 512 code units so a surrogate pair is not split.
  let userAgent = "";
  for (const char of value ?? "") {
    if (userAgent.length + char.length > 512) break;
    const code = char.codePointAt(0) ?? 0;
    userAgent += code <= 31 || code === 127 ? " " : char;
  }
  userAgent = userAgent.trim();
  if (!userAgent || userAgent.includes("@")) return undefined;
  return userAgent;
}
