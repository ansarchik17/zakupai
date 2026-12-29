import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { libsqlDatabase } from "../platform/node/libsql-database.ts";
import { env } from "../platform/node/workers.ts";
import { connect } from "../platform/node/sockets.ts";
import { smtpConfig, smtpTransaction } from "../lib/smtp-transport.ts";

async function withDatabase(
  run: (db: ReturnType<typeof libsqlDatabase>) => Promise<void>,
) {
  const directory = mkdtempSync(path.join(tmpdir(), "zakupai-"));
  const client = createClient({ url: `file:${directory}/test.db` });
  try {
    await client.execute("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER)");
    await run(libsqlDatabase(client));
  } finally {
    client.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

test("libSQL adapter returns plain rows and change counts", () =>
  withDatabase(async (db) => {
    const insert = db.prepare("INSERT INTO t VALUES (?,?)");
    assert.equal((await insert.bind("a", 1).run()).meta.changes, 1);
    const row = await db.prepare("SELECT * FROM t WHERE id=?").bind("a").first();
    assert.deepEqual(row, { id: "a", n: 1 });
    assert.equal(Object.getPrototypeOf(row), Object.prototype);
    assert.equal(await db.prepare("SELECT * FROM t WHERE id='x'").first(), null);
    assert.equal((await db.prepare("SELECT * FROM t").all()).results.length, 1);
  }));

test("libSQL batch shares changes() and rolls back as a whole", () =>
  withDatabase(async (db) => {
    const insert = db.prepare("INSERT INTO t VALUES (?,?)");
    const guarded = db.prepare(
      "INSERT INTO t SELECT ?,0 WHERE changes()>0",
    );
    const update = db.prepare("UPDATE t SET n=n+1 WHERE id=?");
    await insert.bind("a", 1).run();
    const hit = await db.batch([update.bind("a"), guarded.bind("log")]);
    assert.deepEqual(hit.map((r) => r.meta.changes), [1, 1]);
    const miss = await db.batch([update.bind("none"), guarded.bind("log2")]);
    assert.deepEqual(miss.map((r) => r.meta.changes), [0, 0]);
    await assert.rejects(db.batch([insert.bind("b", 1), insert.bind("a", 1)]));
    assert.equal(await db.prepare("SELECT * FROM t WHERE id='b'").first(), null);
  }));

test("Node SMTP socket never sends the password when TLS cannot be established", async () => {
  let received = "";
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.write("220 ready\r\n");
    socket.on("data", (chunk) => {
      received += chunk.toString("latin1");
      if (received.endsWith("STARTTLS\r\n")) socket.write("220 go\r\n");
      else if (received.startsWith("EHLO") && !received.includes("STARTTLS"))
        socket.write("250 ok\r\n");
      else socket.end("not tls\r\n");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as net.AddressInfo;
  const config = smtpConfig({
    SMTP_HOST: "localhost",
    SMTP_USERNAME: "sender@example.test",
    SMTP_PASSWORD: "test-app-password",
  });
  try {
    await assert.rejects(
      smtpTransaction(
        (address, options) =>
          connect({ ...address, hostname: "127.0.0.1", port }, options),
        config,
      ),
    );
    assert.match(received, /^EHLO zakupai\.local\r\nSTARTTLS\r\n/);
    assert.equal(received.includes("AUTH"), false);
  } finally {
    server.close();
  }
});

test("Gmail needs only an address and an app password on Vercel", () => {
  const keys = [
    "TURSO_AUTH_TOKEN",
    "EMAIL_CODE_SECRET",
    "SMTP_USERNAME",
    "SMTP_FROM_EMAIL",
  ];
  const saved = keys.map((key) => [key, process.env[key]] as const);
  try {
    for (const key of keys) delete process.env[key];
    assert.equal(env.EMAIL_CODE_SECRET, undefined);
    assert.equal(env.SMTP_FROM_EMAIL, undefined);
    process.env.TURSO_AUTH_TOKEN = "test-token";
    process.env.SMTP_USERNAME = "sender@example.test";
    assert.match(String(env.EMAIL_CODE_SECRET), /^[a-f0-9]{64}$/);
    assert.equal(env.EMAIL_CODE_SECRET, env.EMAIL_CODE_SECRET);
    assert.equal(env.SMTP_FROM_EMAIL, "sender@example.test");
    process.env.EMAIL_CODE_SECRET = "a".repeat(64);
    process.env.SMTP_FROM_EMAIL = "other@example.test";
    assert.equal(env.EMAIL_CODE_SECRET, "a".repeat(64));
    assert.equal(env.SMTP_FROM_EMAIL, "other@example.test");
  } finally {
    for (const [key, value] of saved)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
});
