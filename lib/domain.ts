import { z } from "zod";

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
/**
 * Splits "38, 38,5, 39" without breaking the half size apart. A comma without a
 * space counts as a decimal one before a single 5, when the size has two digits
 * or the other values are separated by a comma with a space. Semicolons always
 * separate, so any list can be written unambiguously.
 */
export function parseOptions(text: string) {
  const spaced = /,\s/.test(text),
    separator = /[;\n]/.test(text)
      ? /[;\n]/
      : spaced
        ? /(?<!\d),|,(?!5(?!\d))/
        : /(?<!\d\d),|,(?!5(?!\d))/;
  return [
    ...new Set(
      text
        .split(separator)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}
/** The reverse of parseOptions, for editing. */
export const formatOptions = (values: string[]) =>
  values.join(values.some((v) => v.includes(",")) ? "; " : ", ") +
  (values.length === 1 && values[0].includes(",") ? ";" : "");
const label = z.string().trim().min(1).max(80);
export const workspaceInput = z
  .object({ name: label, demo: z.boolean().default(false) })
  .strict();
export const workspaceNameInput = z.object({ name: label }).strict();
export const settingsInput = z
  .object({
    name: label,
    pickup: z.string().trim().min(1).max(300),
    kaspiUrl: z
      .string()
      .trim()
      .max(500)
      .refine((s) => {
        if (!s) return true;
        try {
          const u = new URL(s);
          return (
            u.protocol === "https:" &&
            (u.hostname === "kaspi.kz" ||
              u.hostname.endsWith(".kaspi.kz")) &&
            !u.username &&
            !u.password
          );
        } catch {
          return false;
        }
      }, "Укажите ссылку из Kaspi Pay: https://pay.kaspi.kz/… или https://kaspi.kz/…"),
  })
  .strict();
export const campaignInput = z
  .object({
    name: label,
    supplier: z.string().trim().max(100).default(""),
    closesAt: z.string().datetime(),
  })
  .strict();
/** Editing: an omitted deadline stays as it is. */
export const campaignEditInput = campaignInput
  .extend({ closesAt: z.string().datetime().optional() })
  .strict();
export const productInput = z
  .object({
    campaignId: z.string().uuid(),
    name: label,
    description: z.string().trim().max(1500).default(""),
    price: z.number().int().min(1).max(10000000),
    sizes: z.array(label).min(1).max(30),
    colors: z.array(label).min(1).max(30),
    image: z
      .string()
      .max(1000)
      .default("")
      .refine(
        (s) =>
          !s ||
          /^\/products\/[a-z0-9-]+\.(jpg|webp|png)$/.test(s) ||
          /^https:\/\//.test(s),
        "Используйте ссылку на изображение с https",
      ),
  })
  .strict();
export const productEditInput = productInput
  .omit({ campaignId: true })
  .strict();
export const checkoutInput = z
  .object({
    campaignId: z.string().uuid(),
    customer: z.string().trim().min(2).max(80),
    phone: z
      .string()
      .transform((s) => s.replace(/\D/g, ""))
      .refine(
        (s) => /^[78]\d{10}$/.test(s),
        "Укажите телефон в формате +7 700 123 45 67",
      )
      .transform((s) => "7" + s.slice(1)),
    comment: z.string().trim().max(500).default(""),
    consent: z.literal(true),
    idempotencyKey: z.string().uuid(),
    /** What the buyer saw on screen; the order is refused if prices changed. */
    expectedTotal: z.number().int().optional(),
    items: z
      .array(
        z
          .object({
            productId: z.string().uuid(),
            size: label,
            color: label,
            quantity: z.number().int().min(1).max(20),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();
export type CheckoutInput = z.infer<typeof checkoutInput>;
export const paymentInput = z
  .object({
    amount: z.number().int().min(1).max(100000000),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
export const statusInput = z
  .object({
    status: z.enum([
      "new",
      "purchased",
      "received",
      "ready",
      "delivered",
      "cancelled",
    ]),
    expectedStatus: z.string(),
  })
  .strict();
export const statusLabels: Record<string, string> = {
  new: "Новый",
  purchased: "Выкуплен",
  received: "Получен",
  ready: "К выдаче",
  delivered: "Выдан",
  cancelled: "Отменён",
};
export const nextStatuses: Record<string, string[]> = {
  new: ["purchased", "cancelled"],
  purchased: ["received", "cancelled"],
  received: ["ready", "cancelled"],
  ready: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
};
/** One step back, to correct a mistaken click. */
export const previousStatus: Record<string, string> = {
  purchased: "new",
  received: "purchased",
  ready: "received",
  delivered: "ready",
  cancelled: "new",
};
export const money = (amount: number) =>
  new Intl.NumberFormat("ru-KZ", { maximumFractionDigits: 0 }).format(amount) +
  " ₸";
const russian = new Intl.PluralRules("ru");
/** "1 заказ", "2 заказа", "5 заказов": the number and the matching words. */
export function plural(
  count: number,
  one: string,
  few: string,
  many: string,
) {
  const form = russian.select(count);
  return `${count} ${form === "one" ? one : form === "few" ? few : many}`;
}
export function paymentStatus(paid: number, total: number) {
  return paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid";
}
export const paymentLabels: Record<string, string> = {
  paid: "Оплачено",
  partial: "Частичная оплата",
  unpaid: "Ожидает оплату",
};
/**
 * Spreadsheets turn sizes like "7-8" and "5/6" into dates and an order number
 * like "12E45678" into a power of ten. The ="…" form keeps them as written.
 */
const misread = /^(\d{1,4}([-/.]\d{1,4}){1,2}|\d+e\d+|0\d+)$/i;
export function csv(rows: (string | number)[][]) {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((value) => {
            let s = String(value);
            if (typeof value === "string" && /^[\s]*[=+\-@]/.test(s))
              s = "'" + s;
            else if (typeof value === "string" && misread.test(s))
              s = `="${s}"`;
            return '"' + s.replaceAll('"', '""') + '"';
          })
          .join(";"),
      )
      .join("\r\n")
  );
}
export const sourceLabels: Record<string, string> = {
  web: "По ссылке",
  manual: "Добавлен организатором",
};
/** The order export: readable in a spreadsheet, one order per row. */
export function ordersTable(
  orders: Order[],
  campaigns: Pick<Campaign, "id" | "name">[],
): (string | number)[][] {
  return [
    [
      "Заказ",
      "Клиент",
      "Телефон",
      "Закупка",
      "Состав",
      "Количество, шт.",
      "Сумма, ₸",
      "Оплачено, ₸",
      "Оплата",
      "Выполнение",
      "Комментарий",
      "Источник",
      "Дата",
    ],
    ...orders.map((o) => [
      o.number,
      o.customer,
      o.phone,
      campaigns.find((c) => c.id === o.campaign_id)?.name || "",
      o.items
        .map((i) => `${i.name}, ${i.size}, ${i.color} × ${i.quantity}`)
        .join("; "),
      o.items.reduce((sum, i) => sum + i.quantity, 0),
      o.total,
      o.paid,
      o.status === "cancelled"
        ? "Отменён"
        : paymentLabels[paymentStatus(o.paid, o.total)],
      statusLabels[o.status],
      o.comment,
      sourceLabels[o.source] || o.source,
      new Date(o.created_at)
        .toLocaleString("ru-RU", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Almaty",
        })
        .replace(",", ""),
    ]),
  ];
}
/**
 * Finds a buyer by what people paste: "+7 700 555 44 33", "8 700…", "№82B8".
 * `text` holds everything else that can be searched, such as product names.
 */
export function matchesSearch(query: string, phone: string, text: string) {
  const q = query.trim().toLowerCase().replace(/^№\s*/, "");
  if (!q) return true;
  if (`${text} ${phone}`.toLowerCase().includes(q)) return true;
  if (!/^\+?[\d\s()-]+$/.test(q)) return false;
  const digits = q.replace(/\D/g, "");
  return Boolean(
    digits &&
      (phone.includes(digits) ||
        (digits[0] === "8" && phone.startsWith("7" + digits.slice(1)))),
  );
}
export type Workspace = {
  id: string;
  owner_id: string;
  name: string;
  is_demo: number;
  pickup: string;
  kaspi_url: string;
  created_at: string;
};
export const collecting = (
  c: Pick<Campaign, "status" | "closes_at">,
  time: number,
) => c.status === "open" && Date.parse(c.closes_at) > time;
export type Campaign = {
  id: string;
  workspace_id: string;
  name: string;
  supplier: string;
  status: string;
  closes_at: string;
  created_at: string;
};
export type Product = {
  id: string;
  campaign_id: string;
  workspace_id: string;
  name: string;
  description: string;
  price: number;
  sizes: string[];
  colors: string[];
  image: string;
  active: number;
};
export type Item = {
  id: string;
  product_id: string;
  name: string;
  size: string;
  color: string;
  quantity: number;
  unit_price: number;
  image: string;
};
/** The campaign fields a buyer may see. Supplier details stay with the organizer. */
export type PublicCampaign = Pick<
  Campaign,
  "id" | "name" | "status" | "closes_at"
>;
export type Payment = { id: string; amount: number; created_at: string };
export type PaymentReceipt = {
  id: string;
  orderId: string;
  amount: number;
  paid: number;
  total: number;
};
export type Order = {
  id: string;
  campaign_id: string;
  number: string;
  customer: string;
  phone: string;
  comment: string;
  total: number;
  paid: number;
  status: string;
  source: string;
  payment_reported: number;
  created_at: string;
  items: Item[];
  payments?: Payment[];
};
export type DashboardData = {
  workspace: Workspace;
  campaigns: Campaign[];
  products: Product[];
  orders: Order[];
  activity: { id: string; action: string; actor: string; created_at: string }[];
};
export type ProcurementRow = {
  productId: string;
  name: string;
  image: string;
  color: string;
  size: string;
  quantity: number;
  paidQuantity: number;
};
/** What still has to be bought from the supplier: new orders only. */
export function procurement(
  orders: Order[],
  campaignId?: string,
): ProcurementRow[] {
  const grouped = new Map<string, ProcurementRow>();
  for (const order of orders) {
    if (
      order.status !== "new" ||
      (campaignId && order.campaign_id !== campaignId)
    )
      continue;
    for (const item of order.items) {
      const key = JSON.stringify([item.product_id, item.color, item.size]);
      const row = grouped.get(key) ?? {
        productId: item.product_id,
        name: item.name,
        image: item.image,
        color: item.color,
        size: item.size,
        quantity: 0,
        paidQuantity: 0,
      };
      row.quantity += item.quantity;
      if (order.paid >= order.total) row.paidQuantity += item.quantity;
      grouped.set(key, row);
    }
  }
  return [...grouped.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name, "ru") ||
      a.color.localeCompare(b.color, "ru") ||
      a.size.localeCompare(b.size, "ru", { numeric: true }),
  );
}
