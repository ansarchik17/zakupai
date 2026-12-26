import { tokenHash } from "./auth-crypto.ts";
import type { Database } from "./repository.ts";

/** Counts one attempt. Returns false once `maximum` is exceeded within the window. */
export async function consumeLimit(
  db: Database,
  key: string,
  maximum: number,
  seconds: number,
) {
  const time = new Date().toISOString(),
    until = new Date(Date.now() + seconds * 1000).toISOString();
  const result = await db
    .prepare(
      "INSERT INTO auth_limits (key,attempts,resets_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN resets_at<=? THEN 1 ELSE attempts+1 END,resets_at=CASE WHEN resets_at<=? THEN excluded.resets_at ELSE resets_at END RETURNING attempts",
    )
    .bind(await tokenHash(key), until, time, time)
    .first<{ attempts: number }>();
  return Boolean(result && result.attempts <= maximum);
}

/** One IPv6 subscriber controls a whole /64, so count the network, not the address. */
export function clientNetwork(ip: string) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("::"),
    left = head ? head.split(":") : [],
    right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [
          ...left,
          ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"),
          ...right,
        ];
  return (
    groups
      .slice(0, 4)
      .map((g) => g.replace(/^0+(?=.)/, ""))
      .join(":") + "::/64"
  );
}
