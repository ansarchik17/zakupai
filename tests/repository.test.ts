import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { Repository } from "../lib/repository.ts";
import { leaveDemo, seedDemo } from "../lib/demo.ts";
import type { Database } from "../lib/repository.ts";
import { checkoutInput, csv, formatOptions, matchesSearch, ordersTable, parseOptions, plural, procurement, productInput, settingsInput } from "../lib/domain.ts";
import { validationMessage } from "../lib/validation-message.ts";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  for (const file of readdirSync("drizzle")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    sqlite.exec(readFileSync(`drizzle/${file}`, "utf8"));
  class Prepared {
    sql: string;
    values: (string | number | null)[] = [];
    constructor(sql: string) {
      this.sql = sql;
    }
    bind(...values: unknown[]) {
      this.values = values as (string | number | null)[];
      return this;
    }
    async first<T>() {
      return (sqlite.prepare(this.sql).get(...this.values) ?? null) as T | null;
    }
    async all<T>() {
      return { results: sqlite.prepare(this.sql).all(...this.values) as T[] };
    }
    execute() {
      const result = sqlite.prepare(this.sql).run(...this.values);
      return { meta: { changes: Number(result.changes) } };
    }
    async run() {
      return this.execute();
    }
  }
  const db = {
    prepare: (sql: string) => new Prepared(sql),
    batch: async (statements: Prepared[]) => {
      sqlite.exec("BEGIN");
      try {
        const result = statements.map((s) => s.execute());
        sqlite.exec("COMMIT");
        return result;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as Database;
  return { sqlite, db, repo: new Repository(db) };
}
async function fixture() {
  const f = setup();
  await f.repo.createWorkspace("owner-a", { name: "Тестовая группа" });
  const campaignId = await f.repo.createCampaign("owner-a", {
    name: "Обувь",
    closesAt: new Date(Date.now() + 86400000).toISOString(),
  });
  const productId = await f.repo.createProduct("owner-a", {
    campaignId,
    name: "Кроссовки",
    price: 14500,
    sizes: ["38", "39"],
    colors: ["Белый", "Чёрный"],
  });
  const input = () => ({
    campaignId,
    customer: "Тестовый покупатель",
    phone: "70000000001",
    consent: true as const,
    idempotencyKey: crypto.randomUUID(),
    items: [{ productId, size: "38", color: "Белый", quantity: 2 }],
  });
  return { ...f, campaignId, productId, input };
}

test("цена считается на сервере, а снимок заказа переживает изменение каталога", async () => {
  const f = await fixture();
  const result = await f.repo.createOrder(f.input());
  f.sqlite
    .prepare("UPDATE products SET price=1,name='Другое название' WHERE id=?")
    .run(f.productId);
  const { order } = await f.repo.publicOrder(result.token);
  assert.equal(order.total, 29000);
  assert.equal(order.items[0].unit_price, 14500);
  assert.equal(order.items[0].name, "Кроссовки");
  await assert.rejects(() => f.repo.createOrder({ ...f.input(), total: 1 }));
  f.sqlite.close();
});
test("повтор запроса не дублирует заказ, позиции или событие", async () => {
  const f = await fixture(),
    input = f.input();
  const [a, b] = await Promise.all([
    f.repo.createOrder(input),
    f.repo.createOrder(input),
  ]);
  assert.equal(a.id, b.id);
  assert.equal(a.token, b.token);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM orders").get()!.n, 1);
  assert.equal(
    f.sqlite.prepare("SELECT COUNT(*) n FROM order_items").get()!.n,
    1,
  );
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM activity").get()!.n, 1);
  await assert.rejects(() =>
    f.repo.createOrder({ ...input, customer: "Другой покупатель" }),
  );
  f.sqlite.close();
});
test("закрытая и просроченная закупки не принимают новые заказы", async () => {
  const f = await fixture();
  await f.repo.setCampaign("owner-a", f.campaignId, "closed");
  await assert.rejects(() => f.repo.createOrder(f.input()));
  await f.repo.setCampaign("owner-a", f.campaignId, "open");
  f.sqlite
    .prepare("UPDATE campaigns SET closes_at=? WHERE id=?")
    .run("2000-01-01T00:00:00.000Z", f.campaignId);
  await assert.rejects(() => f.repo.createOrder(f.input()));
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM orders").get()!.n, 0);
  f.sqlite.close();
});
test("размер, цвет и количество проверяются до записи", async () => {
  const f = await fixture();
  for (const patch of [
    { size: "100" },
    { color: "Красный" },
    { quantity: 0 },
    { quantity: 1.5 },
    { quantity: 21 },
  ]) {
    const d = f.input();
    await assert.rejects(() =>
      f.repo.createOrder({ ...d, items: [{ ...d.items[0], ...patch }] }),
    );
  }
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM orders").get()!.n, 0);
  f.sqlite.close();
});
test("организатор не читает и не изменяет данные другого пространства", async () => {
  const f = await fixture(),
    o = await f.repo.createOrder(f.input());
  await f.repo.createWorkspace("owner-b", { name: "Другая группа" });
  assert.equal((await f.repo.dashboard("owner-b"))!.orders.length, 0);
  await assert.rejects(() =>
    f.repo.pay("owner-b", o.id, {
      amount: 100,
      idempotencyKey: crypto.randomUUID(),
    }),
  );
  await assert.rejects(() =>
    f.repo.setOrderStatus("owner-b", o.id, {
      expectedStatus: "new",
      status: "purchased",
    }),
  );
  await assert.rejects(() =>
    f.repo.toggleProduct("owner-b", f.productId, false),
  );
  await assert.rejects(() => f.repo.createOrder(f.input(), "owner-b"));
  assert.equal((await f.repo.publicOrder(o.token)).order.paid, 0);
  f.sqlite.close();
});
test("частичная оплата, повторы и конкурентные подтверждения не создают переплату", async () => {
  const f = await fixture(),
    o = await f.repo.createOrder(f.input()),
    first = { amount: 5000, idempotencyKey: crypto.randomUUID() };
  await f.repo.pay("owner-a", o.id, first);
  await f.repo.pay("owner-a", o.id, first);
  assert.equal((await f.repo.publicOrder(o.token)).order.paid, 5000);
  await assert.rejects(() =>
    f.repo.pay("owner-a", o.id, {
      amount: 25000,
      idempotencyKey: crypto.randomUUID(),
    }),
  );
  const attempts = await Promise.allSettled([
    f.repo.pay("owner-a", o.id, {
      amount: 20000,
      idempotencyKey: crypto.randomUUID(),
    }),
    f.repo.pay("owner-a", o.id, {
      amount: 20000,
      idempotencyKey: crypto.randomUUID(),
    }),
  ]);
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await f.repo.publicOrder(o.token)).order.paid, 25000);
  f.sqlite.close();
});
test("сообщение покупателя об оплате не подтверждает деньги", async () => {
  const f = await fixture(),
    o = await f.repo.createOrder(f.input());
  await f.repo.reportPayment(o.token);
  const result = await f.repo.publicOrder(o.token);
  assert.equal(result.order.payment_reported, 1);
  assert.equal(result.order.paid, 0);
  assert.equal(result.order.status, "new");
  await assert.rejects(() => f.repo.publicOrder("неверный-токен"));
  f.sqlite.close();
});
test("выдача требует оплаты, переходы последовательны, устаревшее состояние отклоняется", async () => {
  const f = await fixture(),
    o = await f.repo.createOrder(f.input());
  await assert.rejects(() =>
    f.repo.setOrderStatus("owner-a", o.id, {
      expectedStatus: "new",
      status: "delivered",
    }),
  );
  for (const [expectedStatus, status] of [
    ["new", "purchased"],
    ["purchased", "received"],
    ["received", "ready"],
  ])
    await f.repo.setOrderStatus("owner-a", o.id, { expectedStatus, status });
  await assert.rejects(() =>
    f.repo.setOrderStatus("owner-a", o.id, {
      expectedStatus: "new",
      status: "purchased",
    }),
  );
  await assert.rejects(() =>
    f.repo.setOrderStatus("owner-a", o.id, {
      expectedStatus: "ready",
      status: "delivered",
    }),
  );
  await f.repo.pay("owner-a", o.id, {
    amount: 29000,
    idempotencyKey: crypto.randomUUID(),
  });
  await f.repo.setOrderStatus("owner-a", o.id, {
    expectedStatus: "ready",
    status: "delivered",
  });
  assert.equal((await f.repo.publicOrder(o.token)).order.status, "delivered");
  assert.equal(
    f.sqlite
      .prepare("SELECT COUNT(*) n FROM activity WHERE action LIKE '%Выдан%'")
      .get()!.n,
    1,
  );
  f.sqlite.close();
});
test("закупка не завершается с невыданными заказами, оплаченный заказ не отменяется без возврата", async () => {
  const f = await fixture(),
    o = await f.repo.createOrder(f.input());
  await f.repo.setCampaign("owner-a", f.campaignId, "closed");
  await assert.rejects(() =>
    f.repo.setCampaign("owner-a", f.campaignId, "completed"),
  );
  await f.repo.pay("owner-a", o.id, {
    amount: 1000,
    idempotencyKey: crypto.randomUUID(),
  });
  await assert.rejects(() =>
    f.repo.setOrderStatus("owner-a", o.id, {
      expectedStatus: "new",
      status: "cancelled",
    }),
  );
  assert.equal((await f.repo.publicOrder(o.token)).order.status, "new");
  f.sqlite.close();
});
test("выкуп различает цвета и размеры, исключает отмены и частично оплаченные единицы", async () => {
  const f = await fixture();
  const a = await f.repo.createOrder(f.input());
  await f.repo.pay("owner-a", a.id, {
    amount: 29000,
    idempotencyKey: crypto.randomUUID(),
  });
  const d = f.input();
  await f.repo.createOrder({
    ...d,
    items: [{ ...d.items[0], color: "Чёрный", quantity: 1 }],
  });
  const b = await f.repo.createOrder(f.input());
  await f.repo.setOrderStatus("owner-a", b.id, {
    expectedStatus: "new",
    status: "cancelled",
  });
  const rows = procurement((await f.repo.dashboard("owner-a"))!.orders);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.color === "Белый")!.quantity, 2);
  assert.equal(rows.find((r) => r.color === "Белый")!.paidQuantity, 2);
  assert.equal(rows.find((r) => r.color === "Чёрный")!.quantity, 1);
  assert.equal(rows.find((r) => r.color === "Чёрный")!.paidQuantity, 0);
  f.sqlite.close();
});
test("экспорт экранирует формулы и кавычки", () => {
  const text = csv([['=HYPERLINK("test")', "+123", "Обычный; текст", 42]]);
  assert.ok(text.startsWith("\uFEFF"));
  assert.ok(text.includes('"\'=HYPERLINK(""test"")"'));
  assert.ok(text.includes('"\'+123"'));
  assert.ok(text.includes('"Обычный; текст"'));
  assert.ok(text.includes('"42"'));
});

test("повторяющиеся строки не обходят ограничение количества варианта", async () => {
  const f = await fixture(),
    d = f.input();
  await assert.rejects(() =>
    f.repo.createOrder({
      ...d,
      items: [
        { ...d.items[0], quantity: 15 },
        { ...d.items[0], quantity: 10 },
      ],
    }),
  );
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM orders").get()!.n, 0);
  f.sqlite.close();
});

test("равные частичные оплаты имеют разные квитанции, повтор возвращает ту же", async () => {
  const f = await fixture(), o = await f.repo.createOrder(f.input());
  try {
    const input = { amount: 5000, idempotencyKey: crypto.randomUUID() };
    const first = await f.repo.pay("owner-a", o.id, input);
    assert.deepEqual({ ...first }, { id: first.id, orderId: o.id, amount: 5000, paid: 5000, total: 29000 });
    assert.deepEqual(await f.repo.pay("owner-a", o.id, input), first);
    const second = await f.repo.pay("owner-a", o.id, { ...input, idempotencyKey: crypto.randomUUID() });
    assert.notEqual(first.id, second.id);
    assert.equal(second.paid, 10000);
    const replay = await f.repo.pay("owner-a", o.id, input);
    assert.equal(replay.id, first.id);
    assert.equal(replay.paid, 10000);
    await assert.rejects(() => f.repo.pay("owner-a", o.id, { ...input, amount: 6000 }));
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM payments").get()!.n, 2);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM activity WHERE action LIKE 'Подтверждена оплата%'").get()!.n, 2);
  } finally { f.sqlite.close(); }
});

test("ссылка ручного заказа доступна владельцу после перезагрузки, чужому пространству — нет", async () => {
  const f = await fixture();
  try {
    const o = await f.repo.createOrder(f.input(), "owner-a");
    assert.equal((await f.repo.dashboard("owner-a"))!.orders[0].source, "manual");
    const reloaded = new Repository(f.db);
    assert.deepEqual(await reloaded.orderLink("owner-a", o.id), { path: `/order/${o.token}`, number: o.number });
    await f.repo.createWorkspace("owner-b", { name: "Другая группа" });
    await assert.rejects(() => reloaded.orderLink("owner-b", o.id), { status: 404 });
    await assert.rejects(() => reloaded.orderLink("owner-a", crypto.randomUUID()), { status: 404 });
    assert.equal((await reloaded.publicOrder(o.token)).order.number, o.number);
    assert.equal("public_token" in (await reloaded.dashboard("owner-a"))!.orders[0], false);
  } finally { f.sqlite.close(); }
});

test("конкурентное открытие не возобновляет завершённую закупку", async () => {
  const f = await fixture();
  try {
    const results = await Promise.allSettled([
      f.repo.setCampaign("owner-a", f.campaignId, "completed"),
      f.repo.setCampaign("owner-a", f.campaignId, "open"),
    ]);
    assert.equal(results[0].status, "fulfilled");
    assert.equal(results[1].status, "rejected");
    assert.equal((await f.repo.dashboard("owner-a"))!.campaigns[0].status, "completed");
    await assert.rejects(() => f.repo.setCampaign("owner-a", f.campaignId, "closed"));
  } finally { f.sqlite.close(); }
});

test("конкурентные оплата и отмена сохраняют согласованное состояние", async () => {
  const f = await fixture(), o = await f.repo.createOrder(f.input());
  try {
    const results = await Promise.allSettled([
      f.repo.pay("owner-a", o.id, { amount: 1000, idempotencyKey: crypto.randomUUID() }),
      f.repo.setOrderStatus("owner-a", o.id, { expectedStatus: "new", status: "cancelled" }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const { order } = await f.repo.publicOrder(o.token);
    assert.ok((order.status === "cancelled" && order.paid === 0) || (order.status === "new" && order.paid === 1000));
  } finally { f.sqlite.close(); }
});
test("страница закупки не раскрывает поставщика", async () => {
  const f = await fixture();
  f.sqlite.prepare("UPDATE campaigns SET supplier='Секретный поставщик'").run();
  const shop = await f.repo.shop(f.campaignId);
  assert.ok(!JSON.stringify(shop).includes("Секретный поставщик"));
  assert.deepEqual(Object.keys(shop.campaign).sort(), ["closes_at", "id", "name", "status"]);
  assert.equal((await f.repo.dashboard("owner-a"))!.campaigns[0].supplier, "Секретный поставщик");
  f.sqlite.close();
});
test("отменённая оплата возвращает остаток, сохраняет историю и открывает отмену заказа", async () => {
  const f = await fixture();
  await f.repo.createWorkspace("owner-b", { name: "Чужая группа" });
  const order = await f.repo.createOrder(f.input()),
    key = crypto.randomUUID();
  const payment = await f.repo.pay("owner-a", order.id, { amount: 29000, idempotencyKey: key });
  const cancel = () => f.repo.setOrderStatus("owner-a", order.id, { status: "cancelled", expectedStatus: "new" });
  await assert.rejects(cancel, /отмените оплату/);
  await assert.rejects(() => f.repo.reversePayment("owner-b", order.id, payment.id), { status: 404 });
  const other = await f.repo.createOrder(f.input());
  await assert.rejects(() => f.repo.reversePayment("owner-a", other.id, payment.id), { status: 404 });
  assert.equal((await f.repo.publicOrder(order.token)).order.paid, 29000);

  const results = await Promise.all([
    f.repo.reversePayment("owner-a", order.id, payment.id),
    f.repo.reversePayment("owner-a", order.id, payment.id),
  ]);
  assert.deepEqual(results.map((r) => r.paid), [0, 0]);
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM activity WHERE action LIKE 'Отменена оплата%'").get()!.n, 1);
  assert.ok(f.sqlite.prepare("SELECT reversed_at FROM payments WHERE id=?").get(payment.id)!.reversed_at);
  // A replayed request must not report a reversed payment as received.
  await assert.rejects(() => f.repo.pay("owner-a", order.id, { amount: 29000, idempotencyKey: key }), { status: 409 });
  const right = await f.repo.pay("owner-a", order.id, { amount: 1000, idempotencyKey: crypto.randomUUID() });
  assert.equal(right.paid, 1000);
  const saved = (await f.repo.dashboard("owner-a"))!.orders.find((o) => o.id === order.id)!;
  assert.deepEqual([saved.paid, saved.payments!.map((p) => p.amount)], [1000, [1000]]);
  await f.repo.reversePayment("owner-a", order.id, right.id);
  await cancel();
  f.sqlite.close();
});
test("выдача не засчитывает отменённую оплату", async () => {
  const f = await fixture(), order = await f.repo.createOrder(f.input());
  const payment = await f.repo.pay("owner-a", order.id, { amount: 29000, idempotencyKey: crypto.randomUUID() });
  for (const [expectedStatus, status] of [["new", "purchased"], ["purchased", "received"], ["received", "ready"]])
    await f.repo.setOrderStatus("owner-a", order.id, { expectedStatus, status });
  await f.repo.reversePayment("owner-a", order.id, payment.id);
  await assert.rejects(() => f.repo.setOrderStatus("owner-a", order.id, { expectedStatus: "ready", status: "delivered" }), /полную оплату/);
  f.sqlite.close();
});
test("выкупленный заказ уходит из списка на выкуп", async () => {
  const f = await fixture(), order = await f.repo.createOrder(f.input());
  await f.repo.createOrder(f.input());
  const quantity = async () => procurement((await f.repo.dashboard("owner-a"))!.orders).reduce((s, r) => s + r.quantity, 0);
  assert.equal(await quantity(), 4);
  await f.repo.setOrderStatus("owner-a", order.id, { expectedStatus: "new", status: "purchased" });
  assert.equal(await quantity(), 2);
  f.sqlite.close();
});
test("отключённый организатор не принимает заказы, после включения приём возвращается", async () => {
  const f = await fixture(), input = f.input();
  const existing = await f.repo.createOrder(input);
  f.sqlite.prepare("INSERT INTO users (id,email,name,password_hash,role,status,created_at) VALUES ('owner-a','a@example.test','А','x','organizer','disabled','2026-01-01')").run();
  await assert.rejects(() => f.repo.createOrder(f.input()), { status: 409 });
  assert.equal((await f.repo.shop(f.campaignId)).campaign.status, "closed");
  assert.equal((await f.repo.publicOrder(existing.token)).order.number, existing.number);
  f.sqlite.prepare("UPDATE users SET status='active'").run();
  assert.equal((await f.repo.shop(f.campaignId)).campaign.status, "open");
  await f.repo.createOrder(f.input());
  f.sqlite.close();
});
test("настройки принимают только ссылки Kaspi", () => {
  const parse = (kaspiUrl: string) => settingsInput.safeParse({ name: "Группа", pickup: "Самовывоз", kaspiUrl }).success;
  for (const url of ["", "https://pay.kaspi.kz/pay/abc123", "https://kaspi.kz/pay/abc"]) assert.equal(parse(url), true, url);
  for (const url of ["http://pay.kaspi.kz/pay/a", "https://evilkaspi.kz/pay", "https://pay.kaspi.kz.evil.test/pay", "https://user@pay.kaspi.kz/pay"]) assert.equal(parse(url), false, url);
});
test("спам заказами ограничен по адресу, телефону и закупке", async () => {
  const f = await fixture();
  let n = 0;
  const order = (ip: string | null, phone = `7000${String(++n).padStart(7, "0")}`) =>
    f.repo.createOrder({ ...f.input(), phone }, undefined, { ip });
  for (let i = 0; i < 20; i++) await order("203.0.113.1");
  await assert.rejects(() => order("203.0.113.1"), { status: 429 });
  await order("203.0.113.2");
  // Addresses of one IPv6 /64 network share a counter.
  for (let i = 0; i < 20; i++) await order(`2001:db8:0:1::${i + 1}`);
  await assert.rejects(() => order("2001:0db8:0000:0001:ffff:1:2:3"), { status: 429 });
  await order("2001:db8:0:2::1");
  for (let i = 0; i < 5; i++) await order(null, "77770000000");
  await assert.rejects(() => order(null, "77770000000"), { status: 429 });
  // The organizer is never limited, even for the same phone.
  for (let i = 0; i < 25; i++) await f.repo.createOrder({ ...f.input(), phone: "77770000000" }, "owner-a");
  let accepted = 0;
  while (accepted < 400 && (await order(null).then(() => true, () => false))) accepted++;
  assert.equal(20 + 1 + 20 + 1 + 5 + accepted, 300);
  f.sqlite.exec("UPDATE auth_limits SET resets_at='2020-01-01T00:00:00.000Z'");
  await order("203.0.113.1");
  f.sqlite.close();
});
test("повтор запроса и ошибка в заказе не расходуют лимит", async () => {
  const f = await fixture(), input = f.input(), buyer = { ip: "203.0.113.9" };
  const first = await f.repo.createOrder(input, undefined, buyer);
  for (let i = 0; i < 30; i++) assert.equal((await f.repo.createOrder(input, undefined, buyer)).id, first.id);
  for (let i = 0; i < 30; i++)
    await assert.rejects(() => f.repo.createOrder({ ...f.input(), items: [{ ...input.items[0], size: "99" }] }, undefined, buyer), { status: 409 });
  await f.repo.createOrder(f.input(), undefined, buyer);
  f.sqlite.close();
});
test("после подтверждения оплаты покупатель может сообщить о следующей", async () => {
  const f = await fixture(), order = await f.repo.createOrder(f.input());
  const reported = async () => (await f.repo.publicOrder(order.token)).order.payment_reported;
  await f.repo.reportPayment(order.token);
  await assert.rejects(() => f.repo.pay("owner-a", order.id, { amount: 99999, idempotencyKey: crypto.randomUUID() }));
  assert.equal(await reported(), 1);
  const payment = { amount: 5000, idempotencyKey: crypto.randomUUID() };
  await f.repo.pay("owner-a", order.id, payment);
  assert.equal(await reported(), 0);
  await f.repo.reportPayment(order.token);
  // A repeated request for the old payment must not hide the new report.
  await f.repo.pay("owner-a", order.id, payment);
  assert.equal(await reported(), 1);
  f.sqlite.close();
});
test("закупку и товар меняет только владелец, оформленный заказ не меняется", async () => {
  const f = await fixture(), order = await f.repo.createOrder(f.input());
  await f.repo.createWorkspace("owner-b", { name: "Чужая группа" });
  const product = { name: "Кеды", price: 20000, sizes: ["40"], colors: ["Синий"] };
  await assert.rejects(() => f.repo.updateProduct("owner-b", f.productId, product), { status: 404 });
  await assert.rejects(() => f.repo.updateCampaign("owner-b", f.campaignId, { name: "Взлом" }), { status: 404 });
  await f.repo.updateProduct("owner-a", f.productId, product);
  const saved = (await f.repo.shop(f.campaignId)).products[0];
  assert.deepEqual([saved.name, saved.price, saved.sizes], ["Кеды", 20000, ["40"]]);
  assert.equal((await f.repo.publicOrder(order.token)).order.total, 29000);

  f.sqlite.prepare("UPDATE campaigns SET closes_at='2020-01-01T00:00:00.000Z'").run();
  await f.repo.updateCampaign("owner-a", f.campaignId, { name: "Новое имя", supplier: "Рынок" });
  const campaign = async () => (await f.repo.dashboard("owner-a"))!.campaigns[0];
  assert.deepEqual([(await campaign()).name, (await campaign()).closes_at], ["Новое имя", "2020-01-01T00:00:00.000Z"]);
  await assert.rejects(() => f.repo.updateCampaign("owner-a", f.campaignId, { name: "Имя", closesAt: "2020-02-01T00:00:00.000Z" }), /в будущем/);
  await f.repo.updateCampaign("owner-a", f.campaignId, { name: "Имя", closesAt: new Date(Date.now() + 86400000).toISOString() });
  await f.repo.createOrder({ ...f.input(), items: [{ productId: f.productId, size: "40", color: "Синий", quantity: 1 }] });
  f.sqlite.prepare("UPDATE campaigns SET status='completed'").run();
  await assert.rejects(() => f.repo.updateCampaign("owner-a", f.campaignId, { name: "Поздно" }), { status: 409 });
  f.sqlite.close();
});
test("заказ по устаревшей цене отклоняется", async () => {
  const f = await fixture();
  await f.repo.createOrder({ ...f.input(), expectedTotal: 29000 });
  await assert.rejects(() => f.repo.createOrder({ ...f.input(), expectedTotal: 28000 }), /Цена изменилась/);
  f.sqlite.close();
});
test("полученный, но не забранный заказ отменяется после отмены оплаты", async () => {
  for (const last of ["received", "ready"]) {
    const f = await fixture(), order = await f.repo.createOrder(f.input());
    const payment = await f.repo.pay("owner-a", order.id, { amount: 29000, idempotencyKey: crypto.randomUUID() });
    const steps = ["new", "purchased", "received", "ready"];
    for (let i = 0; i < steps.indexOf(last); i++)
      await f.repo.setOrderStatus("owner-a", order.id, { expectedStatus: steps[i], status: steps[i + 1] });
    const cancel = () => f.repo.setOrderStatus("owner-a", order.id, { expectedStatus: last, status: "cancelled" });
    await assert.rejects(cancel, /отмените оплату/);
    await f.repo.reversePayment("owner-a", order.id, payment.id);
    await cancel();
    await f.repo.setCampaign("owner-a", f.campaignId, "completed");
    f.sqlite.close();
  }
});
test("ошибки проверки написаны без технических слов", async () => {
  const f = await fixture();
  const message = (schema: typeof checkoutInput | typeof productInput, input: unknown) => {
    const result = schema.safeParse(input);
    assert.equal(result.success, false);
    return validationMessage(result.error!);
  };
  const texts = [
    message(checkoutInput, { ...f.input(), customer: " а" }),
    message(checkoutInput, { ...f.input(), phone: "123" }),
    message(checkoutInput, { ...f.input(), consent: false }),
    message(checkoutInput, { ...f.input(), items: [] }),
    message(checkoutInput, { ...f.input(), extra: 1 }),
    message(checkoutInput, null),
    message(productInput, { campaignId: f.campaignId, name: "", price: 1.5, sizes: [], colors: ["x"] }),
  ];
  assert.equal(texts[0], "«Имя»: минимум символов — 2");
  assert.equal(texts[1], "Укажите телефон в формате +7 700 123 45 67");
  for (const text of texts) assert.doesNotMatch(text.replace(/Email|Kaspi/g, ""), /[a-z]/i, text);
  f.sqlite.close();
});

test("половинные размеры не разбиваются на два", () => {
  const cases: [string, string[]][] = [
    ["38, 38,5, 39", ["38", "38,5", "39"]],
    ["38,38,5,39", ["38", "38,5", "39"]],
    ["7, 7,5, 8", ["7", "7,5", "8"]],
    ["7,5; 8", ["7,5", "8"]],
    ["4,5,6", ["4", "5", "6"]],
    ["35,36,37", ["35", "36", "37"]],
    ["48,50,52", ["48", "50", "52"]],
    ["S,M, L,,S", ["S", "M", "L"]],
    ["Белый, Чёрный", ["Белый", "Чёрный"]],
    [" , ", []],
  ];
  for (const [text, expected] of cases) assert.deepEqual(parseOptions(text), expected, text);
  for (const values of [["7,5"], ["38", "38,5"], ["S", "M"], ["Один"]])
    assert.deepEqual(parseOptions(formatOptions(values)), values);
});

test("выход из демо удаляет только пример и сохраняет своё", async () => {
  const f = setup();
  await f.repo.createWorkspace("demo", { name: "Пример", demo: true });
  await seedDemo(f.db, "demo");
  await f.repo.createWorkspace("other", { name: "Чужое демо", demo: true });
  await seedDemo(f.db, "other");
  const seeded = (await f.repo.dashboard("demo"))!,
    sample = seeded.products[0];
  const order = (campaignId: string, productId: string, size: string, color: string, phone: string) =>
    f.repo.createOrder({
      campaignId, customer: "Айгуль", phone, consent: true, idempotencyKey: crypto.randomUUID(),
      items: [{ productId, size, color, quantity: 1 }],
    });
  // A real order placed on a sample product keeps that product and its campaign.
  const kept = await order(sample.campaign_id, sample.id, sample.sizes[0], sample.colors[0], "77001234567");
  const own = await f.repo.createCampaign("demo", { name: "Своя", closesAt: new Date(Date.now() + 864e5).toISOString() });
  await f.repo.createProduct("demo", { campaignId: own, name: "Свой товар", price: 500, sizes: ["M"], colors: ["Белый"] });
  await assert.rejects(() => leaveDemo(f.db, "demo", { name: " " }));
  await leaveDemo(f.db, "demo", { name: "Моя группа" });
  await leaveDemo(f.db, "demo", { name: "Повтор" });
  const data = (await f.repo.dashboard("demo"))!;
  assert.deepEqual([data.workspace.name, data.workspace.is_demo], ["Моя группа", 0]);
  assert.deepEqual(data.orders.map((o) => o.id), [kept.id]);
  assert.deepEqual(data.products.map((p) => p.name).sort(), [sample.name, "Свой товар"].sort());
  assert.equal(data.campaigns.length, 2);
  assert.equal((await f.repo.dashboard("other"))!.orders.length, 12);
  await seedDemo(f.db, "demo");
  assert.equal((await f.repo.dashboard("demo"))!.orders.length, 1);
  await leaveDemo(f.db, "other", { name: "Чистое" });
  const clean = (await f.repo.dashboard("other"))!;
  assert.deepEqual([clean.orders, clean.products, clean.campaigns, clean.activity], [[], [], [], []]);
});

test("состояние заказа возвращается на шаг назад, пока закупка не завершена", async () => {
  const f = await fixture(),
    order = await f.repo.createOrder(f.input()),
    go = (expectedStatus: string, status: string, owner = "owner-a") =>
      f.repo.setOrderStatus(owner, order.id, { expectedStatus, status }),
    status = async () => (await f.repo.publicOrder(order.token)).order.status;
  await go("new", "cancelled");
  await go("cancelled", "new");
  await go("new", "purchased");
  await go("purchased", "received");
  await go("received", "purchased");
  await assert.rejects(go("purchased", "ready"), /недоступно/);
  await go("purchased", "new");
  assert.equal(await status(), "new");
  assert.equal(procurement((await f.repo.dashboard("owner-a"))!.orders).length, 1);
  await go("new", "cancelled");
  await f.repo.setCampaign("owner-a", f.campaignId, "completed");
  await assert.rejects(go("cancelled", "new"), /Закупка завершена/);
  assert.equal(await status(), "cancelled");
});

test("ложное сообщение об оплате снимает только владелец, покупатель может сообщить снова", async () => {
  const f = await fixture(),
    order = await f.repo.createOrder(f.input()),
    reported = async () => (await f.repo.publicOrder(order.token)).order.payment_reported,
    events = () => f.sqlite.prepare("SELECT COUNT(*) n FROM activity WHERE action LIKE '%не поступили'").get()!.n;
  await f.repo.createWorkspace("owner-b", { name: "Чужая" });
  await f.repo.reportPayment(order.token);
  await assert.rejects(f.repo.dismissPaymentReport("owner-b", order.id), /не найден/);
  assert.equal(await reported(), 1);
  await f.repo.dismissPaymentReport("owner-a", order.id);
  await f.repo.dismissPaymentReport("owner-a", order.id);
  assert.deepEqual([await reported(), events()], [0, 1]);
  await f.repo.reportPayment(order.token);
  assert.equal(await reported(), 1);
});

test("выгрузка заказов содержит товары, размеры, цвета и понятные подписи", async () => {
  const f = await fixture(),
    input = f.input();
  await f.repo.createOrder({ ...input, comment: "=1+1", items: [...input.items, { ...input.items[0], size: "39", color: "Чёрный", quantity: 1 }] });
  f.sqlite.prepare("UPDATE orders SET created_at='2026-12-29T20:05:00.000Z'").run();
  const data = (await f.repo.dashboard("owner-a"))!,
    [head, row] = ordersTable(data.orders, data.campaigns),
    cell = (name: string) => row[head.indexOf(name)];
  assert.equal(row.length, head.length);
  assert.deepEqual(String(cell("Состав")).split("; ").sort(), ["Кроссовки, 38, Белый × 2", "Кроссовки, 39, Чёрный × 1"]);
  assert.deepEqual([cell("Количество, шт."), cell("Источник"), cell("Дата")], [3, "По ссылке", "30.12.2026 01:05"]);
  assert.match(csv([row]), /"'=1\+1"/);
});

test("поиск находит покупателя по телефону в любом виде и по номеру с №", () => {
  const find = (query: string) => matchesSearch(query, "77005554433", "Айгуль 82B86777 Кроссовки");
  for (const query of ["", " ", "+7 700 555 44 33", "+77005554433", "87005554433", "8 (700) 555-44-33", "555 44 33", "77005554433", "№82B86777", "№ 82b8", "82B86777", "айгуль", "кросс"])
    assert.equal(find(query), true, query);
  for (const query of ["+7 701", "8701", "№99", "Мария", "+", "8 555"])
    assert.equal(find(query), false, query);
});

test("оплату выданного заказа нельзя отменить, пока он не возвращён в «К выдаче»", async () => {
  const f = await fixture(), order = await f.repo.createOrder(f.input()),
    go = (expectedStatus: string, status: string) => f.repo.setOrderStatus("owner-a", order.id, { expectedStatus, status }),
    payment = await f.repo.pay("owner-a", order.id, { amount: 29000, idempotencyKey: crypto.randomUUID() });
  for (const [from, to] of [["new", "purchased"], ["purchased", "received"], ["received", "ready"], ["ready", "delivered"]])
    await go(from, to);
  await assert.rejects(f.repo.reversePayment("owner-a", order.id, payment.id), /уже выдан/);
  assert.equal((await f.repo.publicOrder(order.token)).order.paid, 29000);
  await go("delivered", "ready");
  assert.equal((await f.repo.reversePayment("owner-a", order.id, payment.id)).paid, 0);
});

test("«Я оплатил» со старой страницы не помечает уже оплаченный заказ", async () => {
  const f = await fixture(), order = await f.repo.createOrder(f.input()),
    payment = await f.repo.pay("owner-a", order.id, { amount: 29000, idempotencyKey: crypto.randomUUID() }),
    reported = async () => (await f.repo.publicOrder(order.token)).order.payment_reported;
  await f.repo.reportPayment(order.token);
  await f.repo.reversePayment("owner-a", order.id, payment.id);
  assert.equal(await reported(), 0);
  await f.repo.reportPayment(order.token);
  assert.equal(await reported(), 1);
});

test("размеры и номера заказов не превращаются в таблице в даты и степени", () => {
  for (const value of ["7-8", "5/6", "10.5", "12E45678", "01234567"])
    assert.equal(csv([[value]]), `\uFEFF"=""${value}"""`);
  for (const value of ["38", "38,5", "XL", "82B86777", "Синий"])
    assert.equal(csv([[value]]), `\uFEFF"${value}"`);
  assert.equal(csv([[29000]]), '\uFEFF"29000"');
});

test("слова согласуются с числом", () => {
  assert.deepEqual([0, 1, 2, 5, 11, 21, 22].map((n) => plural(n, "заказ", "заказа", "заказов")),
    ["0 заказов", "1 заказ", "2 заказа", "5 заказов", "11 заказов", "21 заказ", "22 заказа"]);
});
