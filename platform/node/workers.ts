import { createHmac } from "node:crypto";
import { createClient } from "@libsql/client";
import type { Database } from "../../lib/repository.ts";
import { libsqlDatabase } from "./libsql-database.ts";

// Stands in for `cloudflare:workers` when the app runs on Node (see next.config.ts).
let connection: Database | undefined;
function connect() {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) return undefined;
  return (connection ??= libsqlDatabase(
    createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }),
  ));
}

// Email codes live for 10 minutes, so their signing key can come from a secret
// that every deployment with a database already has.
function emailCodeSecret() {
  const token = process.env.TURSO_AUTH_TOKEN;
  return (
    process.env.EMAIL_CODE_SECRET ||
    (token &&
      createHmac("sha256", token).update("zakupai-email-code").digest("hex"))
  );
}

export const env = new Proxy({} as Record<string, unknown>, {
  get(_, key) {
    if (key === "DB") return connect();
    if (key === "EMAIL_CODE_SECRET") return emailCodeSecret();
    const value = process.env[String(key)];
    // Gmail sends from the account itself, so a separate sender is optional.
    if (key === "SMTP_FROM_EMAIL")
      return value || process.env.SMTP_USERNAME || undefined;
    return value || undefined;
  },
});
