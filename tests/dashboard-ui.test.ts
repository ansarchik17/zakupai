import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import React, { useState } from "react";
import type { Order } from "../lib/domain.ts";
import { Repository } from "../lib/repository.ts";
import { testDatabase } from "./helpers/database.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
for (const key of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLDialogElement", "Node", "MutationObserver", "location", "history", "getComputedStyle", "FormData"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as unknown as Record<string, unknown>)[key] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
const { render, screen, within, waitFor, cleanup, act, fireEvent } = await import("@testing-library/react");
const { default: userEvent } = await import("@testing-library/user-event");
mkdirSync("work", { recursive: true });
const directory = mkdtempSync(resolve("work/component-tests-"));
const outfile = resolve(directory, "components.mjs");
await build({
  stdin: { contents: 'export {OrderDetails, initials} from "./components/dashboard-forms"; export {Dashboard} from "./components/dashboard"; export {AdminDashboard} from "./components/admin-dashboard"; export {OrderStatus} from "./components/order-status"; export {deadlineText} from "./components/primitives"; export {restoreCart, unavailable, orderKey} from "./components/use-cart";', resolveDir: process.cwd(), loader: "tsx" },
  outfile, bundle: true, packages: "external", platform: "node", format: "esm", jsx: "automatic",
  plugins: [{ name: "test-navigation", setup(build) {
    build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "test" }));
    build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "test-link" }));
    build.onLoad({ filter: /.*/, namespace: "test-link" }, () => ({ contents: 'export default "a";' }));
    build.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: "export const useRouter=()=>({replace(){},refresh(){}});" }));
  } }],
});
const { AdminDashboard, deadlineText, OrderStatus, OrderDetails, initials, Dashboard, restoreCart, unavailable, orderKey } = await import(pathToFileURL(outfile).href);
const originalFetch = globalThis.fetch;
afterEach(() => { cleanup(); globalThis.fetch = originalFetch; history.replaceState({}, "", "/"); });
after(() => { dom.window.close(); rmSync(directory, { recursive: true, force: true }); });

async function fixture() {
  const { db, sqlite } = testDatabase(), repo = new Repository(db);
  await repo.createWorkspace("ui-owner", { name: "Тестовая группа" });
  const campaignId = await repo.createCampaign("ui-owner", { name: "Тестовая закупка", closesAt: new Date(Date.now() + 86400000).toISOString() });
  const productId = await repo.createProduct("ui-owner", { campaignId, name: "Тестовый товар", price: 10000, sizes: ["M"], colors: ["Белый"] });
  const input = { campaignId, customer: "Тестовый покупатель", phone: "70000000001", consent: true, idempotencyKey: crypto.randomUUID(), items: [{ productId, size: "M", color: "Белый", quantity: 1 }] };
  const created = await repo.createOrder(input, "ui-owner");
  return { repo, sqlite, created, input, data: (await repo.dashboard("ui-owner"))! };
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
function adminProps(status = "active") {
  const user = { id: "u1", email: "o@example.test", name: "Айгуль", role: "organizer", status, created_at: "2026-12-01T00:00:00.000Z", last_login_at: null, workspace_name: "Группа", campaigns: 1, orders: 2 };
  return { initial: { users: [user], invitations: [] }, userName: "Админ", mailSetup: "ready" };
}
async function enterPayment(user: ReturnType<typeof userEvent.setup>, amount: number) {
  const input = screen.getByRole("spinbutton", { name: "Сумма поступившей оплаты" });
  await user.clear(input);
  await user.type(input, String(amount));
  await user.click(screen.getByRole("button", { name: "Подтвердить оплату" }));
}
function detailProps(order: Order) {
  return { order, campaignName: "Тестовая закупка", busy: false, error: "", onClose() {}, onStatus: async () => true };
}

test("форма принимает две равные частичные оплаты в одном открытом заказе", async () => {
  const f = await fixture(), keys: string[] = [];
  try {
    function Harness() {
      const [order, setOrder] = useState(f.data.orders[0]);
      return React.createElement(OrderDetails, { ...detailProps(order), onPay: async (input: { idempotencyKey: string }) => {
        keys.push(input.idempotencyKey);
        const receipt = await f.repo.pay("ui-owner", order.id, input);
        setOrder((o) => ({ ...o, paid: receipt.paid }));
        return true;
      } });
    }
    render(React.createElement(Harness));
    const user = userEvent.setup();
    await enterPayment(user, 5000);
    await waitFor(() => assert.equal((screen.getByRole("spinbutton") as HTMLInputElement).value, "5000"));
    await user.click(screen.getByRole("button", { name: "Подтвердить оплату" }));
    await waitFor(() => assert.equal(screen.queryByRole("spinbutton"), null));
    assert.equal((await f.repo.publicOrder(f.created.token)).order.paid, 10000);
    assert.equal(new Set(keys).size, 2);
  } finally { f.sqlite.close(); }
});

test("потерянный ответ повторяется с прежним ключом, следующая оплата получает новый", async () => {
  const f = await fixture(), keys: string[] = [];
  try {
    function Harness() {
      const [order, setOrder] = useState(f.data.orders[0]);
      return React.createElement(OrderDetails, { ...detailProps(order), onPay: async (input: { idempotencyKey: string }) => {
        keys.push(input.idempotencyKey);
        const receipt = await f.repo.pay("ui-owner", order.id, input);
        if (keys.length === 1) return false; // Server committed; client did not receive acknowledgement.
        setOrder((o) => ({ ...o, paid: receipt.paid }));
        return true;
      } });
    }
    render(React.createElement(Harness));
    const user = userEvent.setup();
    await enterPayment(user, 5000);
    await user.click(screen.getByRole("button", { name: "Подтвердить оплату" }));
    await waitFor(() => assert.equal(keys.length, 2));
    assert.equal(keys[0], keys[1]);
    assert.equal((await f.repo.publicOrder(f.created.token)).order.paid, 5000);
    await user.click(screen.getByRole("button", { name: "Подтвердить оплату" }));
    await waitFor(() => assert.equal(screen.queryByRole("spinbutton"), null));
    assert.notEqual(keys[1], keys[2]);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM payments").get()!.n, 2);
  } finally { f.sqlite.close(); }
});

test("два синхронных submit во время запроса отправляют одну оплату", async () => {
  const f = await fixture();
  try {
    let calls = 0, finish!: (value: boolean) => void;
    render(React.createElement(OrderDetails, { ...detailProps(f.data.orders[0]), onPay: async () => {
      calls++;
      return new Promise<boolean>((resolve) => { finish = resolve; });
    } }));
    const form = screen.getByRole("button", { name: "Подтвердить оплату" }).closest("form")!;
    act(() => { fireEvent.submit(form); fireEvent.submit(form); });
    assert.equal(calls, 1);
    assert.equal((screen.getByRole("spinbutton") as HTMLInputElement).disabled, true);
    await act(async () => { finish(true); });
  } finally { f.sqlite.close(); }
});

test("Dashboard обновляет баланс по квитанции, когда обновление списка недоступно", async () => {
  const f = await fixture();
  try {
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/payments")) return json(await f.repo.pay("ui-owner", f.created.id, JSON.parse(String(init?.body))));
      throw new Error("Соединение прервано");
    };
    render(React.createElement(Dashboard, { initial: f.data, userName: "Тестовый организатор" }));
    const user = userEvent.setup();
    await user.click(screen.getByText(`№${f.created.number}`));
    await enterPayment(user, 5000);
    await waitFor(() => assert.match(screen.getByRole("alert").textContent!, /Действие сохранено/));
    const dialog = within(screen.getByRole("dialog"));
    assert.match(dialog.getByText("Оплата подтверждена").closest("div")!.textContent!, /5[\s\u00a0]?000/);
    assert.equal((dialog.getByRole("spinbutton") as HTMLInputElement).value, "5000");
    await user.click(dialog.getByRole("button", { name: "Подтвердить оплату" }));
    await waitFor(() => assert.equal(dialog.queryByRole("spinbutton"), null));
    assert.equal((await f.repo.publicOrder(f.created.token)).order.paid, 10000);
  } finally { f.sqlite.close(); }
});

test("старое фоновое чтение не отменяет подтверждённую оплату", async () => {
  const f = await fixture();
  try {
    let firstRead!: (response: Response) => void, reads = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/payments")) return json(await f.repo.pay("ui-owner", f.created.id, JSON.parse(String(init?.body))));
      if (String(url) === "/api/workspace") {
        if (++reads === 1) return new Promise<Response>((resolve) => { firstRead = resolve; });
        return json({ data: await f.repo.dashboard("ui-owner") });
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    render(React.createElement(Dashboard, { initial: f.data, userName: "Тестовый организатор" }));
    act(() => { window.dispatchEvent(new dom.window.Event("focus")); });
    const user = userEvent.setup();
    await user.click(screen.getByText(`№${f.created.number}`));
    await enterPayment(user, 5000);
    await waitFor(() => assert.equal(reads, 2));
    await act(async () => { firstRead(json({ data: f.data })); });
    assert.equal((screen.getByRole("spinbutton") as HTMLInputElement).value, "5000");
    await user.click(screen.getByRole("button", { name: "Подтвердить оплату" }));
    await waitFor(() => assert.equal(screen.queryByRole("spinbutton"), null));
    assert.equal((await f.repo.publicOrder(f.created.token)).order.paid, 10000);
  } finally { f.sqlite.close(); }
});

test("ручной заказ показывает ссылку при сбое обновления списка и после нового входа", async () => {
  const f = await fixture();
  try {
    let created = f.created;
    globalThis.fetch = async (url, init) => {
      if (String(url) === "/api/orders") {
        created = await f.repo.createOrder(JSON.parse(String(init?.body)), "ui-owner");
        return json(created);
      }
      if (String(url).endsWith("/link")) return json(await f.repo.orderLink("ui-owner", created.id));
      if (String(url) === "/api/workspace") throw new Error("Обновление списка временно недоступно");
      throw new Error(`Unexpected request: ${url}`);
    };
    render(React.createElement(Dashboard, { initial: f.data, userName: "Тестовый организатор" }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Добавить заказ" }));
    await user.type(screen.getByLabelText("Имя покупателя"), "Ручной покупатель");
    await user.type(screen.getByLabelText("Телефон"), "+7 000 000 00 02");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Сохранить заказ" }));
    const address = await screen.findByRole("textbox", { name: "Адрес заказа" });
    const expected = `http://localhost/order/${created.token}`;
    assert.equal((address as HTMLInputElement).value, expected);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Скопировать ссылку" }));
    assert.equal(await navigator.clipboard.readText(), expected);
    cleanup();
    render(React.createElement(Dashboard, { initial: await f.repo.dashboard("ui-owner"), userName: "Тестовый организатор" }));
    await user.click(screen.getByText(`№${created.number}`));
    await user.click(screen.getByRole("button", { name: "Получить ссылку покупателя" }));
    await waitFor(() => assert.equal((screen.getByRole("textbox", { name: "Адрес заказа" }) as HTMLInputElement).value, expected));
  } finally { f.sqlite.close(); }
});

test("ошибочная оплата отменяется в деталях заказа только после подтверждения", async () => {
  const f = await fixture();
  try {
    await f.repo.pay("ui-owner", f.created.id, { amount: 10000, idempotencyKey: crypto.randomUUID() });
    let deletes = 0;
    globalThis.fetch = async (url, init) => {
      if (init?.method === "DELETE") {
        deletes++;
        return json(await f.repo.reversePayment("ui-owner", f.created.id, String(url).split("/").pop()!));
      }
      if (String(url) === "/api/workspace") return json({ data: await f.repo.dashboard("ui-owner") });
      throw new Error(`Unexpected request: ${url}`);
    };
    render(React.createElement(Dashboard, { initial: await f.repo.dashboard("ui-owner"), userName: "Тестовый организатор" }));
    const user = userEvent.setup();
    await user.click(screen.getByText(`№${f.created.number}`));
    const dialog = within(screen.getByRole("dialog"));
    assert.equal(dialog.queryByRole("button", { name: "Отменить заказ" }), null);
    await user.click(dialog.getByRole("button", { name: /^Отменить оплату/ }));
    assert.equal(deletes, 0);
    await user.click(dialog.getByRole("button", { name: "Да, отменить оплату" }));
    await waitFor(() => assert.equal((dialog.getByRole("spinbutton") as HTMLInputElement).value, "10000"));
    assert.equal(deletes, 1);
    assert.ok(dialog.getByRole("button", { name: "Отменить заказ" }));
    assert.equal((await f.repo.publicOrder(f.created.token)).order.paid, 0);
  } finally { f.sqlite.close(); }
});

test("закрытие сбора требует подтверждения, закрытый сбор можно открыть, истёкший завершается сразу", async () => {
  const f = await fixture();
  try {
    await f.repo.setOrderStatus("ui-owner", f.created.id, { status: "cancelled", expectedStatus: "new" });
    const sent: string[] = [];
    globalThis.fetch = async (url, init) => {
      if (init?.method === "PATCH") {
        const { status } = JSON.parse(String(init.body));
        sent.push(status);
        await f.repo.setCampaign("ui-owner", String(url).split("/").pop()!, status);
        return json({ ok: true });
      }
      return json({ data: await f.repo.dashboard("ui-owner") });
    };
    const show = async () => render(React.createElement(Dashboard, { initial: await f.repo.dashboard("ui-owner"), userName: "Тест", initialView: "campaigns" }));
    await show();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Закрыть сбор" }));
    assert.deepEqual(sent, []);
    await user.click(screen.getByRole("button", { name: "Да, закрыть" }));
    await user.click(await screen.findByRole("button", { name: "Открыть сбор снова" }));
    await screen.findByRole("button", { name: "Закрыть сбор" });
    assert.deepEqual(sent, ["closed", "open"]);
    cleanup();
    f.sqlite.prepare("UPDATE campaigns SET closes_at='2020-01-01T00:00:00.000Z'").run();
    await show();
    await user.click(screen.getByRole("button", { name: "Завершить" }));
    await user.click(screen.getByRole("button", { name: "Да, завершить" }));
    await waitFor(() => assert.equal((screen.getByRole("button", { name: "Завершена" }) as HTMLButtonElement).disabled, true));
    assert.deepEqual(sent, ["closed", "open", "completed"]);
  } finally { f.sqlite.close(); }
});

test("новый заказ не предлагает закупку с истёкшим сроком", async () => {
  const f = await fixture();
  try {
    await f.repo.createCampaign("ui-owner", { name: "Истёкшая", closesAt: new Date(Date.now() + 60000).toISOString() });
    f.sqlite.prepare("UPDATE campaigns SET closes_at='2020-01-01T00:00:00.000Z',created_at='2099-01-01' WHERE name='Истёкшая'").run();
    render(React.createElement(Dashboard, { initial: await f.repo.dashboard("ui-owner"), userName: "Тест" }));
    await userEvent.setup().click(screen.getByRole("button", { name: "Добавить заказ" }));
    const options = within(screen.getByLabelText("Закупка")).getAllByRole("option");
    assert.deepEqual(options.map((o) => o.textContent), ["Тестовая закупка"]);
  } finally { f.sqlite.close(); }
});

test("кабинет сообщает об истёкшем входе и потере связи", async () => {
  const f = await fixture();
  try {
    let answer: () => Promise<Response> = async () => json({ error: "Войдите" }, 401);
    globalThis.fetch = async () => answer();
    render(React.createElement(Dashboard, { initial: f.data, userName: "Тест" }));
    const focus = () => act(async () => { window.dispatchEvent(new dom.window.Event("focus")); });
    assert.ok(screen.getByText(/Данные сохранены/));
    await focus();
    await waitFor(() => assert.ok(screen.getByRole("link", { name: "Войти снова" })));
    assert.equal(screen.queryByText(/Данные сохранены/), null);
    answer = async () => { throw new TypeError("Failed to fetch"); };
    await focus();
    await waitFor(() => assert.ok(screen.getByText(/Нет связи с сервером/)));
    answer = async () => json({ data: await f.repo.dashboard("ui-owner") });
    await focus();
    await waitFor(() => assert.ok(screen.getByText(/Данные сохранены/)));
  } finally { f.sqlite.close(); }
});

test("корзина восстанавливается по текущим ценам, повтор заказа сохраняет ключ", async () => {
  const f = await fixture();
  try {
    const [product] = f.data.products, good = { id: product.id, size: "M", color: "Белый", quantity: 2 };
    const raw = JSON.stringify([good, { ...good, size: "XXL" }, { ...good, id: "gone" }, { ...good, quantity: 0.5 }, null]);
    const cart = restoreCart(raw, [{ ...product, price: 777 }]);
    assert.deepEqual(cart.map((i: { quantity: number; product: { price: number } }) => [i.quantity, i.product.price]), [[2, 777]]);
    assert.deepEqual([restoreCart("", [product]), restoreCart("{битый", [product]), restoreCart("{}", [product])], [[], [], []]);
    const key = await orderKey("c1", "заказ 1");
    assert.equal(await orderKey("c1", "заказ 1"), key);
    assert.notEqual(await orderKey("c1", "заказ 2"), key);
  } finally { f.sqlite.close(); }
});

test("заказ отменяется только после подтверждения, ошибочная отмена возвращается", async () => {
  const f = await fixture();
  try {
    const sent: string[] = [];
    globalThis.fetch = async (url, init) => {
      if (init?.method === "PATCH") {
        const input = JSON.parse(String(init.body));
        sent.push(input.status);
        await f.repo.setOrderStatus("ui-owner", f.created.id, input);
        return json({ ok: true });
      }
      return json({ data: await f.repo.dashboard("ui-owner") });
    };
    render(React.createElement(Dashboard, { initial: f.data, userName: "Тест" }));
    const user = userEvent.setup();
    await user.click(screen.getByText(`№${f.created.number}`));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Отменить заказ" }));
    assert.deepEqual(sent, []);
    await user.click(dialog.getByRole("button", { name: "Не отменять" }));
    await user.click(dialog.getByRole("button", { name: "Отменить заказ" }));
    await user.click(dialog.getByRole("button", { name: "Да, отменить заказ" }));
    await user.click(await dialog.findByRole("button", { name: /Вернуть «Новый»/ }));
    await dialog.findByRole("button", { name: "Отметить выкуп" });
    assert.deepEqual(sent, ["cancelled", "new"]);
  } finally { f.sqlite.close(); }
});

test("срок сбора показывает время по Казахстану", () => {
  assert.match(deadlineText("2027-01-05T04:30:00.000Z"), /^5 янв\.?.* 09:30$/);
});

test("пропавшие из продажи товары корзины называются покупателю", async () => {
  const f = await fixture();
  try {
    const [product] = f.data.products, good = { id: product.id, name: product.name, size: "M", color: "Белый", quantity: 1 };
    const raw = JSON.stringify([good, { ...good, id: "gone", name: "Скрытый" }, { ...good, size: "XXL" }, { id: "old", size: "M", color: "Белый", quantity: 1 }, null]);
    assert.deepEqual(unavailable(raw, [product]), ["Скрытый (M, Белый)", "Тестовый товар (XXL, Белый)", "Товар"]);
    assert.deepEqual([unavailable(JSON.stringify([good]), [product]), unavailable("", [product]), unavailable("{битый", [product])], [[], [], []]);
  } finally { f.sqlite.close(); }
});

test("подсказка «Проверить оплаты» открывает столько заказов, сколько обещает", async () => {
  const f = await fixture();
  try {
    await f.repo.createOrder({ ...f.input, idempotencyKey: crypto.randomUUID() }, "ui-owner");
    const paid = await f.repo.createOrder({ ...f.input, idempotencyKey: crypto.randomUUID() }, "ui-owner");
    await f.repo.pay("ui-owner", f.created.id, { amount: 4000, idempotencyKey: crypto.randomUUID() });
    await f.repo.pay("ui-owner", paid.id, { amount: 10000, idempotencyKey: crypto.randomUUID() });
    render(React.createElement(Dashboard, { initial: await f.repo.dashboard("ui-owner"), userName: "Тест" }));
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Поиск заказов"), "ничего такого");
    await user.click(screen.getByRole("button", { name: /Проверить оплаты\s*2 заказов ждут/ }));
    assert.ok(screen.getByText(/Показано 2 из 3/));
    assert.equal(screen.queryByText(`№${paid.number}`), null);
    await user.click(screen.getByRole("button", { name: "Частично" }));
    assert.ok(screen.getByText(/Показано 1 из 3/));
  } finally { f.sqlite.close(); }
});

test("окно, закрытое браузером во время сохранения, открывается снова", async () => {
  const f = await fixture();
  try {
    render(React.createElement(OrderDetails, { ...detailProps(f.data.orders[0]), busy: true, onPay: async () => true }));
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    dialog.removeAttribute("open");
    fireEvent(dialog, new dom.window.Event("close"));
    assert.equal(dialog.open, true);
  } finally { f.sqlite.close(); }
});

test("случайное касание рядом с формой не теряет введённое", async () => {
  const f = await fixture();
  try {
    render(React.createElement(Dashboard, { initial: f.data, userName: "Тест", initialView: "products" }));
    const user = userEvent.setup(), open = () => user.click(screen.getByRole("button", { name: "Добавить товар" })),
      tap = (down: Element) => {
        const dialog = screen.getByRole("dialog");
        fireEvent.pointerDown(down, { clientX: 5, clientY: 5 });
        fireEvent.click(dialog, { clientX: 5, clientY: 5 });
      };
    dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 500 }) as DOMRect;
    await open();
    tap(screen.getByRole("dialog"));
    assert.equal(screen.queryByRole("dialog"), null);
    await open();
    const name = screen.getByLabelText("Название товара") as HTMLInputElement;
    await user.type(name, "Куртка");
    tap(name);
    assert.equal(screen.queryByText(/не сохранятся/), null);
    tap(screen.getByRole("dialog"));
    assert.ok(screen.getByText(/не сохранятся/));
    await user.click(screen.getByRole("button", { name: "Продолжить" }));
    assert.equal(name.value, "Куртка");
    tap(screen.getByRole("dialog"));
    await user.click(screen.getByRole("button", { name: "Закрыть" }));
    assert.equal(screen.queryByRole("dialog"), null);
  } finally {
    delete (dom.window.HTMLElement.prototype as Partial<HTMLElement>).getBoundingClientRect;
    f.sqlite.close();
  }
});

test("новому организатору подсказывают начать с закупки", async () => {
  const { db, sqlite } = testDatabase(), repo = new Repository(db);
  try {
    await repo.createWorkspace("new", { name: "Новая группа" });
    render(React.createElement(Dashboard, { initial: await repo.dashboard("new"), userName: "Тест", initialView: "products" }));
    assert.equal((screen.getByRole("button", { name: "Добавить товар" }) as HTMLButtonElement).disabled, true);
    await userEvent.setup().click(screen.getByRole("button", { name: "Создать закупку" }));
    assert.ok(screen.getByLabelText("Сбор заказов до"));
  } finally { sqlite.close(); }
});

test("товар закрытой закупки не помечен как принимающий заказы", async () => {
  const f = await fixture();
  try {
    const show = async () => { cleanup(); render(React.createElement(Dashboard, { initial: await f.repo.dashboard("ui-owner"), userName: "Тест", initialView: "products" })); };
    await show();
    assert.ok(screen.getByText("Принимает заказы"));
    await f.repo.setCampaign("ui-owner", f.input.campaignId, "closed");
    await show();
    assert.equal(screen.queryByText("Принимает заказы"), null);
    assert.ok(screen.getByText("Сбор закрыт"));
  } finally { f.sqlite.close(); }
});

test("в отменённом заказе покупателя не просят платить", async () => {
  const f = await fixture();
  try {
    const show = async () => { cleanup(); render(React.createElement(OrderStatus, { initial: await f.repo.publicOrder(f.created.token), token: f.created.token })); };
    await show();
    assert.ok(screen.getByText("Осталось оплатить"));
    await f.repo.setOrderStatus("ui-owner", f.created.id, { status: "cancelled", expectedStatus: "new" });
    await show();
    assert.ok(screen.getByText("Заказ отменён"));
    assert.equal(screen.queryByText("Осталось оплатить"), null);
    assert.equal(screen.queryByRole("button", { name: "Я оплатил" }), null);
  } finally { f.sqlite.close(); }
});

test("организатора отключают только после подтверждения", async () => {
  const sent: unknown[] = [], user = userEvent.setup();
  let status = "active";
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      status = body.active ? "active" : "disabled";
      return json({ ok: true });
    }
    return json(adminProps(status).initial);
  }) as typeof fetch;
  render(React.createElement(AdminDashboard, adminProps()));
  await user.click(screen.getByRole("button", { name: "Отключить" }));
  await user.click(screen.getByRole("button", { name: "Не отключать" }));
  assert.deepEqual(sent, []);
  await user.click(screen.getByRole("button", { name: "Отключить" }));
  await user.click(screen.getByRole("button", { name: "Да, отключить" }));
  await user.click(await screen.findByRole("button", { name: "Включить" }));
  await screen.findByRole("button", { name: "Отключить" });
  assert.deepEqual(sent, [{ active: false }, { active: true }]);
});

test("администратор без своего пространства может вернуться в админку и выйти", () => {
  render(React.createElement(Dashboard, { initial: null, userName: "Админ", userRole: "admin" }));
  assert.equal(screen.getByRole("link", { name: "Администрирование" }).getAttribute("href"), "/admin");
  assert.ok(screen.getByRole("button", { name: "Выйти из аккаунта" }));
});

test("список организаторов обновляется при возвращении на страницу", async () => {
  const fresh = adminProps().initial;
  fresh.users.push({ ...fresh.users[0], id: "u2", name: "Мария", email: "m@example.test" });
  globalThis.fetch = (async () => json(fresh)) as typeof fetch;
  render(React.createElement(AdminDashboard, adminProps()));
  assert.equal(screen.queryByText("Мария"), null);
  fireEvent.focus(window);
  await screen.findByText("Мария");
});

test("истёкший вход администратора предлагает войти снова", async () => {
  globalThis.fetch = (async () => json({ error: "Войдите в аккаунт" }, 401)) as typeof fetch;
  render(React.createElement(AdminDashboard, adminProps()));
  fireEvent.focus(window);
  assert.equal((await screen.findByRole("link", { name: "Войти снова" })).getAttribute("href"), "/login");
});

test("пустой поиск организаторов объясняется, пробел по краям не мешает", async () => {
  const user = userEvent.setup();
  render(React.createElement(AdminDashboard, adminProps()));
  const search = screen.getByRole("textbox", { name: "Поиск по имени или email" });
  await user.type(search, " айгуль ");
  assert.ok(screen.getByText("o@example.test"));
  await user.type(search, "ннн");
  assert.ok(screen.getByText("Никого не нашли"));
});

test("инициалы не ломаются на эмодзи и лишних пробелах", () => {
  assert.deepEqual(["🌸 Айгуль", "Мария  Ли", "Анна", "🌸"].map(initials), ["А", "МЛ", "А", "•"]);
});

test("поиск товаров и покупателей не спотыкается о пробел и объясняет пустой результат", async () => {
  const f = await fixture(), user = userEvent.setup();
  render(React.createElement(Dashboard, { initial: f.data, userName: "Организатор", initialView: "products" }));
  const search = screen.getByRole("textbox", { name: "Поиск товаров" });
  await user.type(search, "товар ");
  assert.ok(screen.getByRole("heading", { name: "Тестовый товар" }));
  await user.type(search, "ннн");
  assert.ok(screen.getByText("Такого товара нет"));
  await user.click(screen.getByRole("button", { name: "Покупатели" }));
  await user.type(screen.getByRole("textbox", { name: "Найти покупателя" }), "ннн");
  assert.ok(screen.getByText("Такого покупателя нет"));
});

test("кнопка «Назад» возвращает в прошлый раздел", async () => {
  const f = await fixture(), user = userEvent.setup();
  render(React.createElement(Dashboard, { initial: f.data, userName: "Организатор" }));
  await user.click(screen.getByRole("button", { name: "Товары" }));
  assert.equal(location.search, "?view=products");
  act(() => history.back());
  await screen.findByRole("heading", { name: /^Заказы/ });
});
