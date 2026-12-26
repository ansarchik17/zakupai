import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

const url = process.env.TURSO_DATABASE_URL;
// Preview deployments have no database, so they never touch live orders.
if (!url && process.env.VERCEL_ENV === "preview") {
  console.warn("No database for this preview: skipping migrations.");
  process.exit(0);
}
if (!url)
  throw new Error(
    "TURSO_DATABASE_URL is not set. Connect a Turso database to the Vercel project first.",
  );
const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
await migrate(drizzle(client), { migrationsFolder: "drizzle" });
client.close();
console.log("Database migrations are up to date.");
