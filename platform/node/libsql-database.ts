import type { Client, InArgs, ResultSet } from "@libsql/client";
import type { Database } from "../../lib/repository.ts";

// libSQL rows also carry index keys; React needs plain objects.
const plainRows = <T>(result: ResultSet) =>
  result.rows.map(
    (row) =>
      Object.fromEntries(
        result.columns.map((column, i) => [column, row[i]]),
      ) as T,
  );
const changes = (result: ResultSet) => ({
  meta: { changes: result.rowsAffected },
});

class Prepared {
  private client: Client;
  readonly sql: string;
  readonly args: unknown[];
  constructor(client: Client, sql: string, args: unknown[] = []) {
    this.client = client;
    this.sql = sql;
    this.args = args;
  }
  bind(...values: unknown[]) {
    return new Prepared(this.client, this.sql, values);
  }
  get statement() {
    return { sql: this.sql, args: this.args as InArgs };
  }
  async first<T>() {
    return (
      plainRows<T>(await this.client.execute(this.statement))[0] ?? null
    );
  }
  async all<T>() {
    return { results: plainRows<T>(await this.client.execute(this.statement)) };
  }
  async run() {
    return changes(await this.client.execute(this.statement));
  }
}

/** The subset of the D1 API used by the repositories, on top of libSQL (Turso). */
export function libsqlDatabase(client: Client): Database {
  return {
    prepare: (sql) => new Prepared(client, sql),
    // Like D1, a batch is one transaction on one connection.
    batch: async (statements) =>
      (
        await client.batch(
          (statements as Prepared[]).map((s) => s.statement),
          "write",
        )
      ).map(changes),
  };
}
