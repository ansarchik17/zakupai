import { createClient } from "@libsql/client";
import type { Database } from "../../lib/repository";
import { libsqlDatabase } from "./libsql-database";

// Stands in for `cloudflare:workers` when the app runs on Node (see next.config.ts).
let connection: Database | undefined;
function connect() {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) return undefined;
  return (connection ??= libsqlDatabase(
    createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }),
  ));
}

export const env = new Proxy({} as Record<string, unknown>, {
  get: (_, key) =>
    key === "DB" ? connect() : process.env[String(key)] || undefined,
});
