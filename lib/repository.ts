import {
  AppError,
  nextStatuses,
  previousStatus,
  statusLabels,
  checkoutInput,
  paymentInput,
  statusInput,
  workspaceInput,
  settingsInput,
  campaignInput,
  campaignEditInput,
  productInput,
  productEditInput,
} from "./domain.ts";
import { clientNetwork, consumeLimit } from "./rate-limit.ts";
import type {
  Workspace,
  Campaign,
  Payment,
  PublicCampaign,
  Product,
  Order,
  Item,
  DashboardData,
  PaymentReceipt,
} from "./domain.ts";

type Statement = {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
};
export type Database = {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
};
// Generous enough for a group ordering at once from one mobile network.
const ORDER_WINDOW_SECONDS = 15 * 60;
const ORDERS_PER_CLIENT = 20;
const ORDERS_PER_PHONE = 5;
const ORDERS_PER_CAMPAIGN = 300;
const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const token = () =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
async function digest(input: unknown) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(input)),
      ),
    ),
  ]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}

export class Repository {
  private db: Database;
  constructor(db: Database) {
    this.db = db;
  }
  async workspace(owner: string) {
    return this.db
      .prepare("SELECT * FROM workspaces WHERE owner_id = ?")
      .bind(owner)
      .first<Workspace>();
  }
  async requireWorkspace(owner: string) {
    const w = await this.workspace(owner);
    if (!w) throw new AppError("Сначала создайте рабочее пространство", 404);
    return w;
  }
  async createWorkspace(owner: string, input: unknown) {
    const data = workspaceInput.parse(input),
      existing = await this.workspace(owner);
    if (existing) return existing;
    await this.db
      .prepare(
        "INSERT INTO workspaces (id,owner_id,name,is_demo,created_at) VALUES (?,?,?,?,?) ON CONFLICT(owner_id) DO NOTHING",
      )
      .bind(uuid(), owner, data.name, Number(data.demo), now())
      .run();
    return this.requireWorkspace(owner);
  }
  async settings(owner: string, input: unknown) {
    const w = await this.requireWorkspace(owner),
      data = settingsInput.parse(input);
    await this.db
      .prepare(
        "UPDATE workspaces SET name=?,pickup=?,kaspi_url=? WHERE id=? AND owner_id=?",
      )
      .bind(data.name, data.pickup, data.kaspiUrl, w.id, owner)
      .run();
  }
  async createCampaign(owner: string, input: unknown) {
    const w = await this.requireWorkspace(owner),
      data = campaignInput.parse(input);
    if (Date.parse(data.closesAt) <= Date.now())
      throw new AppError("Дата завершения должна быть в будущем");
    const id = uuid();
    await this.db
      .prepare(
        "INSERT INTO campaigns (id,workspace_id,name,supplier,closes_at,created_at) VALUES (?,?,?,?,?,?)",
      )
      .bind(
        id,
        w.id,
        data.name,
        data.supplier,
        new Date(data.closesAt).toISOString(),
        now(),
      )
      .run();
    return id;
  }
  async setCampaign(owner: string, id: string, status: string) {
    const w = await this.requireWorkspace(owner);
    if (!["open", "closed", "completed"].includes(status))
      throw new AppError("Неизвестное состояние закупки");
    const c = await this.db
      .prepare("SELECT * FROM campaigns WHERE id=? AND workspace_id=?")
      .bind(id, w.id)
      .first<Campaign>();
    if (!c) throw new AppError("Закупка не найдена", 404);
    if (status === "open" && Date.parse(c.closes_at) <= Date.now())
      throw new AppError("Срок сбора уже закончился. Создайте новую закупку.");
    if (c.status === "completed") throw new AppError("Закупка уже завершена", 409);
    const changed = await this.db
      .prepare(
        "UPDATE campaigns SET status=? WHERE id=? AND workspace_id=? AND status!='completed' AND (?!='completed' OR NOT EXISTS (SELECT 1 FROM orders WHERE campaign_id=? AND status NOT IN ('delivered','cancelled')))",
      )
      .bind(status, id, w.id, status, id)
      .run();
    if (!changed.meta.changes) {
      const current = await this.db.prepare("SELECT status FROM campaigns WHERE id=? AND workspace_id=?")
        .bind(id, w.id).first<{ status: string }>();
      if (current?.status === "completed") throw new AppError("Закупка уже завершена", 409);
      throw new AppError(
        "Сначала выдайте или отмените все заказы закупки",
        409,
      );
    }
  }
  async updateCampaign(owner: string, id: string, input: unknown) {
    const w = await this.requireWorkspace(owner),
      d = campaignEditInput.parse(input);
    if (d.closesAt && Date.parse(d.closesAt) <= Date.now())
      throw new AppError("Дата завершения должна быть в будущем");
    const changed = await this.db
      .prepare(
        "UPDATE campaigns SET name=?,supplier=?,closes_at=COALESCE(?,closes_at) WHERE id=? AND workspace_id=? AND status!='completed'",
      )
      .bind(
        d.name,
        d.supplier,
        d.closesAt ? new Date(d.closesAt).toISOString() : null,
        id,
        w.id,
      )
      .run();
    if (changed.meta.changes) return;
    const exists = await this.db
      .prepare("SELECT id FROM campaigns WHERE id=? AND workspace_id=?")
      .bind(id, w.id)
      .first();
    if (!exists) throw new AppError("Закупка не найдена", 404);
    throw new AppError("Закупка уже завершена", 409);
  }
  async createProduct(owner: string, input: unknown) {
    const w = await this.requireWorkspace(owner),
      d = productInput.parse(input);
    if (
      !(await this.db
        .prepare("SELECT id FROM campaigns WHERE id=? AND workspace_id=?")
        .bind(d.campaignId, w.id)
        .first())
    )
      throw new AppError("Закупка не найдена", 404);
    const id = uuid();
    await this.db
      .prepare(
        "INSERT INTO products (id,workspace_id,campaign_id,name,description,price,sizes,colors,image,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      )
      .bind(
        id,
        w.id,
        d.campaignId,
        d.name,
        d.description,
        d.price,
        JSON.stringify([...new Set(d.sizes)]),
        JSON.stringify([...new Set(d.colors)]),
        d.image,
        now(),
      )
      .run();
    return id;
  }
  /** Placed orders keep their own copy of the name and price. */
  async updateProduct(owner: string, id: string, input: unknown) {
    const w = await this.requireWorkspace(owner),
      d = productEditInput.parse(input);
    const changed = await this.db
      .prepare(
        "UPDATE products SET name=?,description=?,price=?,sizes=?,colors=?,image=? WHERE id=? AND workspace_id=?",
      )
      .bind(
        d.name,
        d.description,
        d.price,
        JSON.stringify([...new Set(d.sizes)]),
        JSON.stringify([...new Set(d.colors)]),
        d.image,
        id,
        w.id,
      )
      .run();
    if (!changed.meta.changes) throw new AppError("Товар не найден", 404);
  }
  async toggleProduct(owner: string, id: string, active: boolean) {
    const w = await this.requireWorkspace(owner);
    if (
      !(
        await this.db
          .prepare("UPDATE products SET active=? WHERE id=? AND workspace_id=?")
          .bind(Number(active), id, w.id)
          .run()
      ).meta.changes
    )
      throw new AppError("Товар не найден", 404);
  }
  async products(campaignId: string) {
    const { results } = await this.db
      .prepare("SELECT * FROM products WHERE campaign_id=? ORDER BY created_at")
      .bind(campaignId)
      .all<
        Omit<Product, "sizes" | "colors"> & { sizes: string; colors: string }
      >();
    return results.map((p) => ({
      ...p,
      sizes: JSON.parse(p.sizes) as string[],
      colors: JSON.parse(p.colors) as string[],
    }));
  }
  private async ownerDisabled(workspaceId: string) {
    return Boolean(
      await this.db
        .prepare(
          "SELECT 1 AS disabled FROM workspaces w JOIN users u ON u.id=w.owner_id WHERE w.id=? AND u.status='disabled'",
        )
        .bind(workspaceId)
        .first(),
    );
  }
  async shop(campaignId: string) {
    const campaign = await this.db
      .prepare("SELECT * FROM campaigns WHERE id=?")
      .bind(campaignId)
      .first<Campaign>();
    if (!campaign) throw new AppError("Закупка не найдена", 404);
    const workspace = await this.db
      .prepare(
        "SELECT name,pickup,kaspi_url,is_demo FROM workspaces WHERE id=?",
      )
      .bind(campaign.workspace_id)
      .first<Pick<Workspace, "name" | "pickup" | "kaspi_url" | "is_demo">>();
    // This object is serialized into a public page: never pass the whole row.
    const publicCampaign: PublicCampaign = {
      id: campaign.id,
      name: campaign.name,
      status: (await this.ownerDisabled(campaign.workspace_id))
        ? "closed"
        : campaign.status,
      closes_at: campaign.closes_at,
    };
    return {
      campaign: publicCampaign,
      workspace: workspace!,
      products: (await this.products(campaignId)).filter((p) => p.active),
    };
  }
  async dashboard(owner: string): Promise<DashboardData | null> {
    const workspace = await this.workspace(owner);
    if (!workspace) return null;
    const { results: campaigns } = await this.db
      .prepare(
        "SELECT * FROM campaigns WHERE workspace_id=? ORDER BY created_at DESC",
      )
      .bind(workspace.id)
      .all<Campaign>();
    const products = (
      await Promise.all(campaigns.map((c) => this.products(c.id)))
    ).flat();
    const { results: rows } = await this.db
      .prepare(
        "SELECT o.id,o.campaign_id,o.number,o.customer,o.phone,o.comment,o.total,o.status,o.source,o.payment_reported,o.created_at,COALESCE((SELECT SUM(amount) FROM payments p WHERE p.order_id=o.id AND p.reversed_at IS NULL),0) AS paid FROM orders o WHERE workspace_id=? ORDER BY created_at DESC",
      )
      .bind(workspace.id)
      .all<Omit<Order, "items" | "payments">>();
    const { results: items } = await this.db
      .prepare(
        "SELECT i.* FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.workspace_id=?",
      )
      .bind(workspace.id)
      .all<Item & { order_id: string }>();
    const { results: payments } = await this.db
      .prepare(
        "SELECT p.id,p.order_id,p.amount,p.created_at FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.workspace_id=? AND p.reversed_at IS NULL ORDER BY p.created_at",
      )
      .bind(workspace.id)
      .all<Payment & { order_id: string }>();
    const orders: Order[] = rows.map((o) => ({
      ...o,
      items: items.filter((i) => i.order_id === o.id),
      payments: payments
        .filter((p) => p.order_id === o.id)
        .map(({ id, amount, created_at }) => ({ id, amount, created_at })),
    }));
    const { results: activity } = await this.db
      .prepare(
        "SELECT id,action,actor,created_at FROM activity WHERE workspace_id=? ORDER BY created_at DESC LIMIT 12",
      )
      .bind(workspace.id)
      .all<DashboardData["activity"][number]>();
    return { workspace, campaigns, products, orders, activity };
  }
  private async limitOrders(
    campaignId: string,
    phone: string,
    ip: string | null,
  ) {
    const limits: [string, number][] = [
      [`order-phone:${campaignId}:${phone}`, ORDERS_PER_PHONE],
      [`order-campaign:${campaignId}`, ORDERS_PER_CAMPAIGN],
    ];
    // Without a trusted address all buyers would share one counter: skip it.
    if (ip) limits.unshift([`order-ip:${clientNetwork(ip)}`, ORDERS_PER_CLIENT]);
    for (const [key, maximum] of limits)
      if (!(await consumeLimit(this.db, key, maximum, ORDER_WINDOW_SECONDS)))
        throw new AppError(
          "Слишком много заказов подряд. Попробуйте через 15 минут или напишите организатору.",
          429,
        );
  }
  /** `buyer` marks an anonymous request from the public page and enables spam limits. */
  async createOrder(
    input: unknown,
    owner?: string,
    buyer?: { ip: string | null },
  ) {
    const d = checkoutInput.parse(input),
      fingerprint = await digest({ ...d, idempotencyKey: undefined });
    const campaign = await this.db
      .prepare("SELECT * FROM campaigns WHERE id=?")
      .bind(d.campaignId)
      .first<Campaign>();
    if (!campaign) throw new AppError("Закупка не найдена", 404);
    if (
      owner &&
      (await this.requireWorkspace(owner)).id !== campaign.workspace_id
    )
      throw new AppError("Закупка не найдена", 404);
    const existing = await this.db
      .prepare(
        "SELECT id,public_token,number,fingerprint FROM orders WHERE campaign_id=? AND idempotency_key=?",
      )
      .bind(d.campaignId, d.idempotencyKey)
      .first<{
        id: string;
        public_token: string;
        number: string;
        fingerprint: string;
      }>();
    if (existing) {
      if (existing.fingerprint !== fingerprint)
        throw new AppError(
          "Этот запрос уже использован для другого заказа",
          409,
        );
      return {
        id: existing.id,
        token: existing.public_token,
        number: existing.number,
      };
    }
    if (
      campaign.status !== "open" ||
      Date.parse(campaign.closes_at) <= Date.now() ||
      (await this.ownerDisabled(campaign.workspace_id))
    )
      throw new AppError("Сбор заказов уже закрыт", 409);
    const products = await this.products(d.campaignId);
    let total = 0;
    const quantities = new Map<string, number>();
    const prepared = d.items.map((item) => {
      const variantKey = JSON.stringify([
        item.productId,
        item.size,
        item.color,
      ]);
      const quantity = (quantities.get(variantKey) || 0) + item.quantity;
      if (quantity > 20)
        throw new AppError("Не больше 20 единиц одного варианта на заказ");
      quantities.set(variantKey, quantity);
      const p = products.find((p) => p.id === item.productId && p.active);
      if (!p || !p.sizes.includes(item.size) || !p.colors.includes(item.color))
        throw new AppError(
          "Товар или выбранный вариант недоступен. Обновите страницу.",
          409,
        );
      total += p.price * item.quantity;
      return { ...item, product: p };
    });
    if (total > 100000000)
      throw new AppError("Сумма заказа превышает допустимую");
    if (d.expectedTotal !== undefined && d.expectedTotal !== total)
      throw new AppError(
        "Цена изменилась. Обновите страницу и проверьте сумму заказа.",
        409,
      );
    // After the replay check and validation, so retries and typos cost nothing.
    if (buyer) await this.limitOrders(d.campaignId, d.phone, buyer.ip);
    const id = uuid(),
      publicToken = token(),
      number = id.slice(0, 8).toUpperCase(),
      time = now();
    const statements = [
      this.db
        .prepare(
          "INSERT INTO orders (id,workspace_id,campaign_id,number,customer,phone,comment,total,source,public_token,idempotency_key,fingerprint,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM campaigns WHERE id=? AND status='open' AND closes_at>?) AND NOT EXISTS (SELECT 1 FROM workspaces w JOIN users u ON u.id=w.owner_id WHERE w.id=? AND u.status='disabled') ON CONFLICT(campaign_id,idempotency_key) DO NOTHING",
        )
        .bind(
          id,
          campaign.workspace_id,
          d.campaignId,
          number,
          d.customer,
          d.phone,
          d.comment,
          total,
          owner ? "manual" : "web",
          publicToken,
          d.idempotencyKey,
          fingerprint,
          time,
          d.campaignId,
          time,
          campaign.workspace_id,
        ),
    ];
    for (const item of prepared)
      statements.push(
        this.db
          .prepare(
            "INSERT INTO order_items (id,order_id,product_id,name,size,color,quantity,unit_price,image) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=?)",
          )
          .bind(
            uuid(),
            id,
            item.productId,
            item.product.name,
            item.size,
            item.color,
            item.quantity,
            item.product.price,
            item.product.image,
            id,
          ),
      );
    statements.push(
      this.db
        .prepare(
          "INSERT INTO activity (id,workspace_id,order_id,action,actor,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=?)",
        )
        .bind(
          uuid(),
          campaign.workspace_id,
          id,
          `Новый заказ №${number}`,
          owner ? "Организатор" : "Покупатель",
          time,
          id,
        ),
    );
    statements.push(
      this.db.prepare("DELETE FROM auth_limits WHERE resets_at<=?").bind(time),
    );
    await this.db.batch(statements);
    const result = await this.db
      .prepare(
        "SELECT id,public_token,number,fingerprint FROM orders WHERE campaign_id=? AND idempotency_key=?",
      )
      .bind(d.campaignId, d.idempotencyKey)
      .first<{
        id: string;
        public_token: string;
        number: string;
        fingerprint: string;
      }>();
    if (!result) throw new AppError("Сбор заказов уже закрыт", 409);
    if (result.fingerprint !== fingerprint)
      throw new AppError("Запрос уже использован", 409);
    return { id: result.id, token: result.public_token, number: result.number };
  }
  async orderLink(owner: string, orderId: string) {
    const w = await this.requireWorkspace(owner);
    const order = await this.db
      .prepare("SELECT public_token,number FROM orders WHERE id=? AND workspace_id=?")
      .bind(orderId, w.id)
      .first<{ public_token: string; number: string }>();
    if (!order) throw new AppError("Заказ не найден", 404);
    return { path: `/order/${order.public_token}`, number: order.number };
  }
  async publicOrder(publicToken: string) {
    if (!/^[a-f0-9]{64}$/.test(publicToken))
      throw new AppError("Заказ не найден", 404);
    const order = await this.db
      .prepare(
        "SELECT o.id,o.number,o.customer,o.comment,o.total,o.status,o.payment_reported,o.created_at,o.workspace_id,o.campaign_id,COALESCE((SELECT SUM(amount) FROM payments p WHERE p.order_id=o.id AND p.reversed_at IS NULL),0) AS paid FROM orders o WHERE public_token=?",
      )
      .bind(publicToken)
      .first<Order & { workspace_id: string }>();
    if (!order) throw new AppError("Заказ не найден", 404);
    const { results: items } = await this.db
      .prepare("SELECT * FROM order_items WHERE order_id=?")
      .bind(order.id)
      .all<Item>();
    const workspace = await this.db
      .prepare(
        "SELECT name,pickup,kaspi_url,is_demo FROM workspaces WHERE id=?",
      )
      .bind(order.workspace_id)
      .first<Pick<Workspace, "name" | "pickup" | "kaspi_url" | "is_demo">>();
    return { order: { ...order, items }, workspace: workspace! };
  }
  async reportPayment(publicToken: string) {
    const { order } = await this.publicOrder(publicToken);
    if (order.status === "cancelled") throw new AppError("Заказ отменён", 409);
    // The buyer's page can be older than the confirmation: nothing is owed then.
    await this.db
      .prepare(
        "UPDATE orders SET payment_reported=1 WHERE public_token=? AND status!='cancelled' AND total>COALESCE((SELECT SUM(amount) FROM payments WHERE order_id=orders.id AND reversed_at IS NULL),0)",
      )
      .bind(publicToken)
      .run();
  }
  /** The money did not arrive: the buyer can report the payment again. */
  async dismissPaymentReport(owner: string, orderId: string) {
    const w = await this.requireWorkspace(owner);
    const order = await this.db
      .prepare("SELECT number FROM orders WHERE id=? AND workspace_id=?")
      .bind(orderId, w.id)
      .first<{ number: string }>();
    if (!order) throw new AppError("Заказ не найден", 404);
    await this.db.batch([
      this.db
        .prepare(
          "UPDATE orders SET payment_reported=0 WHERE id=? AND workspace_id=? AND payment_reported=1",
        )
        .bind(orderId, w.id),
      this.db
        .prepare(
          "INSERT INTO activity (id,workspace_id,order_id,action,actor,created_at) SELECT ?,?,?,?,?,? WHERE changes()>0",
        )
        .bind(
          uuid(),
          w.id,
          orderId,
          `Заказ №${order.number}: сообщение об оплате снято, деньги не поступили`,
          "Организатор",
          now(),
        ),
    ]);
  }
  async pay(owner: string, orderId: string, input: unknown) {
    const w = await this.requireWorkspace(owner),
      d = paymentInput.parse(input);
    const order = await this.db
      .prepare("SELECT * FROM orders WHERE id=? AND workspace_id=?")
      .bind(orderId, w.id)
      .first<Order>();
    if (!order) throw new AppError("Заказ не найден", 404);
    const previous = await this.db
      .prepare(
        "SELECT amount,reversed_at FROM payments WHERE order_id=? AND idempotency_key=?",
      )
      .bind(orderId, d.idempotencyKey)
      .first<{ amount: number; reversed_at: string | null }>();
    if (previous) {
      if (previous.reversed_at)
        throw new AppError(
          "Эта оплата уже отменена. Закройте заказ и подтвердите оплату заново.",
          409,
        );
      if (previous.amount !== d.amount)
        throw new AppError("Запрос уже использован", 409);
      return this.paymentReceipt(orderId, d.idempotencyKey);
    }
    const id = uuid(),
      time = now();
    const result = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO payments (id,order_id,amount,idempotency_key,actor,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM orders o WHERE o.id=? AND o.workspace_id=? AND o.status!='cancelled' AND o.total-COALESCE((SELECT SUM(amount) FROM payments WHERE order_id=o.id AND reversed_at IS NULL),0)>=?) ON CONFLICT(order_id,idempotency_key) DO NOTHING",
        )
        .bind(
          id,
          orderId,
          d.amount,
          d.idempotencyKey,
          owner,
          time,
          orderId,
          w.id,
          d.amount,
        ),
      this.db
        .prepare(
          "INSERT INTO activity (id,workspace_id,order_id,action,actor,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM payments WHERE id=?)",
        )
        .bind(
          uuid(),
          w.id,
          orderId,
          `Подтверждена оплата заказа №${order.number}: ${d.amount} ₸`,
          "Организатор",
          time,
          id,
        ),
      // The report is handled: the buyer can report the next payment.
      this.db
        .prepare(
          "UPDATE orders SET payment_reported=0 WHERE id=? AND EXISTS (SELECT 1 FROM payments WHERE id=?)",
        )
        .bind(orderId, id),
    ]);
    if (!result[0].meta.changes) {
      const replay = await this.db
        .prepare(
          "SELECT amount FROM payments WHERE order_id=? AND idempotency_key=?",
        )
        .bind(orderId, d.idempotencyKey)
        .first<{ amount: number }>();
      if (replay?.amount !== d.amount)
        throw new AppError(
          "Сумма превышает остаток или заказ отменён. Обновите данные.",
          409,
        );
    }
    return this.paymentReceipt(orderId, d.idempotencyKey);
  }
  /** Marks a payment as reversed. The row stays for history; balances ignore it. */
  async reversePayment(owner: string, orderId: string, paymentId: string) {
    const w = await this.requireWorkspace(owner);
    const payment = await this.db
      .prepare(
        "SELECT p.amount,p.reversed_at,o.number,o.status FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.id=? AND p.order_id=? AND o.workspace_id=?",
      )
      .bind(paymentId, orderId, w.id)
      .first<{
        amount: number;
        reversed_at: string | null;
        number: string;
        status: string;
      }>();
    if (!payment) throw new AppError("Оплата не найдена", 404);
    const handedOver = () =>
      new AppError(
        "Заказ уже выдан. Чтобы отменить оплату, сначала верните его в состояние «К выдаче».",
        409,
      );
    // A delivered order is always fully paid, as when it was handed over.
    if (!payment.reversed_at && payment.status === "delivered")
      throw handedOver();
    const time = now();
    // Repeating the request is harmless: only the first one writes history.
    if (!payment.reversed_at) {
      await this.db.batch([
        this.db
          .prepare(
            "UPDATE payments SET reversed_at=? WHERE id=? AND reversed_at IS NULL AND NOT EXISTS (SELECT 1 FROM orders WHERE id=payments.order_id AND status='delivered')",
          )
          .bind(time, paymentId),
        this.db
          .prepare(
            "INSERT INTO activity (id,workspace_id,order_id,action,actor,created_at) SELECT ?,?,?,?,?,? WHERE changes()>0",
          )
          .bind(
            uuid(),
            w.id,
            orderId,
            `Отменена оплата заказа №${payment.number}: ${payment.amount} ₸`,
            "Организатор",
            time,
          ),
      ]);
      const saved = await this.db
        .prepare("SELECT reversed_at FROM payments WHERE id=?")
        .bind(paymentId)
        .first<{ reversed_at: string | null }>();
      // Handed over by another tab between the check and the change.
      if (!saved?.reversed_at) throw handedOver();
    }
    const balance = await this.db
      .prepare(
        "SELECT COALESCE(SUM(amount),0) AS paid FROM payments WHERE order_id=? AND reversed_at IS NULL",
      )
      .bind(orderId)
      .first<{ paid: number }>();
    return { id: paymentId, orderId, paid: balance!.paid };
  }
  private async paymentReceipt(orderId: string, key: string): Promise<PaymentReceipt> {
    const receipt = await this.db.prepare(
      "SELECT p.id,p.order_id AS orderId,p.amount,o.total,(SELECT COALESCE(SUM(amount),0) FROM payments WHERE order_id=o.id AND reversed_at IS NULL) AS paid FROM payments p JOIN orders o ON o.id=p.order_id WHERE p.order_id=? AND p.idempotency_key=?",
    ).bind(orderId, key).first<PaymentReceipt>();
    if (!receipt) throw new AppError("Не удалось получить подтверждение оплаты", 409);
    return receipt;
  }
  async setOrderStatus(owner: string, orderId: string, input: unknown) {
    const w = await this.requireWorkspace(owner),
      d = statusInput.parse(input);
    const order = await this.db
      .prepare(
        "SELECT o.*,COALESCE((SELECT SUM(amount) FROM payments WHERE order_id=o.id AND reversed_at IS NULL),0) AS paid FROM orders o WHERE id=? AND workspace_id=?",
      )
      .bind(orderId, w.id)
      .first<Order>();
    if (!order) throw new AppError("Заказ не найден", 404);
    if (order.status !== d.expectedStatus)
      throw new AppError("Заказ уже изменён. Обновите данные.", 409);
    const back = previousStatus[order.status] === d.status;
    if (!back && !nextStatuses[order.status]?.includes(d.status))
      throw new AppError("Такое изменение состояния недоступно", 409);
    if (d.status === "cancelled" && order.paid > 0)
      throw new AppError(
        "У заказа есть оплата. Верните деньги покупателю, отмените оплату в заказе и повторите.",
        409,
      );
    if (d.status === "delivered" && order.paid < order.total)
      throw new AppError("Перед выдачей подтвердите полную оплату", 409);
    if (
      back &&
      (await this.db
        .prepare("SELECT 1 AS done FROM campaigns WHERE id=? AND status='completed'")
        .bind(order.campaign_id)
        .first())
    )
      throw new AppError(
        "Закупка завершена, состояние заказа больше не меняется",
        409,
      );
    const time = now();
    const updated = await this.db.batch([
      this.db
        .prepare(
          "UPDATE orders SET status=? WHERE id=? AND workspace_id=? AND status=? AND (?!='cancelled' OR NOT EXISTS(SELECT 1 FROM payments WHERE order_id=? AND reversed_at IS NULL)) AND (?!='delivered' OR total<=COALESCE((SELECT SUM(amount) FROM payments WHERE order_id=? AND reversed_at IS NULL),0)) AND (?=0 OR EXISTS(SELECT 1 FROM campaigns WHERE id=orders.campaign_id AND status!='completed'))",
        )
        .bind(
          d.status,
          orderId,
          w.id,
          d.expectedStatus,
          d.status,
          orderId,
          d.status,
          orderId,
          Number(back),
        ),
      this.db
        .prepare(
          "INSERT INTO activity (id,workspace_id,order_id,action,actor,created_at) SELECT ?,?,?,?,?,? WHERE changes()>0",
        )
        .bind(
          uuid(),
          w.id,
          orderId,
          `Заказ №${order.number}: ${back ? "возвращён в состояние «" + statusLabels[d.status] + "»" : statusLabels[d.status]}`,
          "Организатор",
          time,
        ),
    ]);
    if (!updated[0].meta.changes)
      throw new AppError("Заказ изменился. Обновите данные.", 409);
  }
}
