"use client";
import { useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, Search } from "lucide-react";
import { Button, Modal, Field, Empty, Photo, dateText } from "./primitives";
import {
  collecting,
  formatOptions,
  matchesSearch,
  money,
  nextStatuses,
  parseOptions,
  paymentLabels,
  paymentStatus,
  previousStatus,
  statusLabels,
} from "@/lib/domain";
import type { Campaign, DashboardData, Order, Product } from "@/lib/domain";
import { OrderCustomerLink } from "./order-customer-link";

export const initials = (name: string) =>
  // Letters and digits only: half of an emoji would show as a broken sign.
  (name.match(/[\p{L}\p{N}]+/gu) ?? [])
    .slice(0, 2)
    .map((word) => [...word][0])
    .join("")
    .toUpperCase() || "•";
export function localDateTime(value: number) {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function PaymentBadge({ order }: { order: Order }) {
  const state = paymentStatus(order.paid, order.total);
  return (
    <span
      className={`badge ${order.status === "cancelled" ? "neutral" : state}`}
    >
      <span />
      {order.status === "cancelled" ? "Отменён" : paymentLabels[state]}
    </span>
  );
}
type FormProps = {
  data: DashboardData;
  now: number;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (d: unknown) => void;
};
/** Shows how the list was understood before it is saved. */
function OptionsField({
  label,
  name,
  values,
  placeholder,
}: {
  label: string;
  name: string;
  values: string[];
  placeholder: string;
}) {
  const [text, setText] = useState(() => formatOptions(values)),
    options = parseOptions(text);
  return (
    <Field
      label={label}
      hint={options.length ? `Получится: ${options.join(" · ")}` : undefined}
    >
      <input
        name={name}
        required
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
      />
    </Field>
  );
}
export function CampaignForm({
  campaign,
  now,
  busy,
  error,
  onClose,
  onSubmit,
}: Omit<FormProps, "data"> & { campaign?: Campaign }) {
  const deadline = localDateTime(
    campaign ? Date.parse(campaign.closes_at) : now + 7 * 86400000,
  );
  return (
    <Modal
      guard
      title={campaign ? "Изменить закупку" : "Новая закупка"}
      onClose={onClose}
    >
      <form
        className="modal-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget),
            closesAt = String(f.get("closesAt"));
          onSubmit({
            name: f.get("name"),
            supplier: f.get("supplier"),
            // An expired deadline can stay while only the name is corrected.
            ...(campaign && closesAt === deadline
              ? {}
              : { closesAt: new Date(closesAt).toISOString() }),
          });
        }}
      >
        <Field label="Название">
          <input
            name="name"
            defaultValue={campaign?.name}
            placeholder="Например, Обувь на весну"
            required
            maxLength={80}
          />
        </Field>
        <Field label="Поставщик" hint="Покупатели его не видят.">
          <input
            name="supplier"
            defaultValue={campaign?.supplier}
            placeholder="Необязательно"
            maxLength={100}
          />
        </Field>
        <Field label="Сбор заказов до">
          <input
            name="closesAt"
            type="datetime-local"
            required
            min={campaign ? undefined : localDateTime(now + 60000)}
            defaultValue={deadline}
          />
        </Field>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <Button busy={busy} className="full">
          {campaign ? "Сохранить" : "Открыть сбор заказов"}
        </Button>
      </form>
    </Modal>
  );
}
export function ProductForm({
  data,
  now,
  product,
  busy,
  error,
  onClose,
  onSubmit,
}: FormProps & { product?: Product }) {
  return (
    <Modal
      guard
      title={product ? "Изменить товар" : "Добавить товар"}
      onClose={onClose}
    >
      <form
        className="modal-form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          onSubmit({
            ...(product ? {} : { campaignId: f.get("campaignId") }),
            name: f.get("name"),
            description: f.get("description"),
            price: Number(f.get("price")),
            sizes: parseOptions(String(f.get("sizes"))),
            colors: parseOptions(String(f.get("colors"))),
            image: f.get("image"),
          });
        }}
      >
        {product ? (
          <p className="muted small-text">
            В уже оформленных заказах цена и название не изменятся.
          </p>
        ) : (
          <Field label="Закупка">
            <select name="campaignId" required>
              {data.campaigns
                .filter((c) => collecting(c, now))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label="Название товара">
          <input
            name="name"
            required
            maxLength={80}
            defaultValue={product?.name}
            placeholder="Например, Кроссовки Everyday"
          />
        </Field>
        <Field label="Описание">
          <textarea
            name="description"
            rows={2}
            maxLength={1500}
            defaultValue={product?.description}
            placeholder="Что покупателю нужно знать о товаре"
          />
        </Field>
        <Field label="Цена за единицу, ₸">
          <input
            name="price"
            type="number"
            required
            min={1}
            max={10000000}
            step={1}
            defaultValue={product?.price}
            placeholder="14500"
          />
        </Field>
        <div className="form-columns">
          <OptionsField
            label="Размеры через запятую"
            name="sizes"
            values={product?.sizes || []}
            placeholder="38, 38,5, 39"
          />
          <OptionsField
            label="Цвета через запятую"
            name="colors"
            values={product?.colors || []}
            placeholder="Белый, Чёрный"
          />
        </div>
        <Field
          label="Ссылка на фотографию"
          hint="Необязательно. Прямая ссылка https на изображение."
        >
          {/* Demo photos have local paths, which type="url" would reject. */}
          <input
            name="image"
            type={product?.image.startsWith("/") ? "text" : "url"}
            defaultValue={product?.image}
            placeholder="https://…"
          />
        </Field>
        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}
        <Button className="full" busy={busy}>
          {product ? "Сохранить" : "Добавить товар"}
        </Button>
      </form>
    </Modal>
  );
}
export function ManualOrder({
  data,
  now,
  busy,
  error,
  onClose,
  onSubmit,
}: FormProps) {
  const campaigns = data.campaigns.filter((c) => collecting(c, now)),
    [chosen, setCampaign] = useState(""),
    [productId, setProductId] = useState("");
  // The chosen campaign can expire while the form is open.
  const campaign =
    (campaigns.find((c) => c.id === chosen) || campaigns[0])?.id || "";
  const products = data.products.filter(
      (p) => p.campaign_id === campaign && p.active,
    ),
    p = products.find((p) => p.id === productId) || products[0],
    attempt = useRef<{ payload: string; key: string } | null>(null);
  return (
    <Modal guard title="Добавить заказ за покупателя" onClose={onClose}>
      <form
        className="modal-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!p) return;
          const f = new FormData(e.currentTarget),
            d = {
              campaignId: campaign,
              customer: f.get("customer"),
              phone: f.get("phone"),
              comment: f.get("comment"),
              consent: true,
              expectedTotal: p.price * Number(f.get("quantity")),
              items: [
                {
                  productId: p.id,
                  size: f.get("size"),
                  color: f.get("color"),
                  quantity: Number(f.get("quantity")),
                },
              ],
            },
            payload = JSON.stringify(d);
          if (attempt.current?.payload !== payload)
            attempt.current = { payload, key: crypto.randomUUID() };
          onSubmit({ ...d, idempotencyKey: attempt.current.key });
        }}
      >
        <Field label="Закупка">
          <select
            value={campaign}
            onChange={(e) => {
              setCampaign(e.target.value);
              setProductId("");
            }}
          >
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Товар">
          <select
            value={p?.id || ""}
            onChange={(e) => setProductId(e.target.value)}
            required
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {money(p.price)}
              </option>
            ))}
          </select>
        </Field>
        {p ? (
          <div className="form-columns" key={p.id}>
            <Field label="Размер">
              <select name="size">
                {p.sizes.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Цвет">
              <select name="color">
                {p.colors.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Количество">
              <input
                name="quantity"
                type="number"
                defaultValue={1}
                min={1}
                max={20}
                required
              />
            </Field>
          </div>
        ) : (
          <p className="muted">Сначала добавьте товар в закупку.</p>
        )}
        <Field label="Имя покупателя">
          <input name="customer" required minLength={2} maxLength={80} />
        </Field>
        <Field label="Телефон">
          <input
            name="phone"
            type="tel"
            required
            placeholder="+7 700 123 45 67"
          />
        </Field>
        <Field label="Комментарий">
          <textarea name="comment" rows={2} maxLength={500} />
        </Field>
        <label className="checkbox">
          <input type="checkbox" required />
          Покупатель согласовал состав заказа и передачу контакта организатору
        </label>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <Button className="full" disabled={!p} busy={busy}>
          Сохранить заказ
        </Button>
      </form>
    </Modal>
  );
}
export function OrderDetails({
  order,
  campaignName,
  campaignCompleted = false,
  onClose,
  busy,
  error,
  onPay,
  onReverse,
  onStatus,
  onDismissReport,
  customerPath,
}: {
  order: Order;
  campaignName: string;
  campaignCompleted?: boolean;
  onClose: () => void;
  busy: boolean;
  error: string;
  onPay: (d: unknown) => Promise<boolean>;
  onReverse: (paymentId: string) => Promise<boolean>;
  onStatus: (s: string) => Promise<boolean>;
  onDismissReport?: () => Promise<boolean>;
  customerPath?: string;
}) {
  const remaining = order.total - order.paid;
  const [draft, setDraft] = useState({ paid: order.paid, total: order.total, amount: String(remaining) });
  const amountValue = draft.paid === order.paid && draft.total === order.total ? draft.amount : String(remaining);
  const amount = Number(amountValue);
  const attempt = useRef<{ amount: number; key: string } | null>(null);
  const submitting = useRef(false);
  const [paying, setPaying] = useState(false);
  const [reversing, setReversing] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const previous = campaignCompleted ? undefined : previousStatus[order.status];
  return (
    <Modal title={`Заказ №${order.number}`} onClose={onClose}>
      <div className="order-details">
        <div className="details-customer">
          <span className="avatar">{initials(order.customer)}</span>
          <div>
            <h3>{order.customer}</h3>
            <a href={`tel:+${order.phone}`}>+{order.phone}</a>
          </div>
          <PaymentBadge order={order} />
        </div>
        <p className="muted small-text">
          {campaignName} · {dateText(order.created_at)} ·{" "}
          {order.source === "manual"
            ? "Добавлен организатором"
            : "Оформлен по ссылке"}
        </p>
        <div className="detail-items">
          {order.items.map((i) => (
            <div key={i.id} className="detail-item">
              <Photo src={i.image} alt={i.name} />
              <div>
                <strong>{i.name}</strong>
                <small>
                  {i.size} / {i.color} / {i.quantity} шт.
                </small>
              </div>
              <strong>{money(i.unit_price * i.quantity)}</strong>
            </div>
          ))}
        </div>
        {order.comment ? (
          <p className="order-comment">{order.comment}</p>
        ) : null}
        <dl className="order-totals">
          <div>
            <dt>Сумма заказа</dt>
            <dd>{money(order.total)}</dd>
          </div>
          <div>
            <dt>Оплата подтверждена</dt>
            <dd className="green-text">{money(order.paid)}</dd>
          </div>
          {order.status !== "cancelled" ? (
            <div>
              <dt>Осталось оплатить</dt>
              <dd>{money(order.total - order.paid)}</dd>
            </div>
          ) : null}
        </dl>
        {order.payments?.length ? (
          <div className="payment-history">
            <strong>Подтверждённые оплаты</strong>
            {order.payments.map((p) => (
              <div key={p.id} className="payment-row">
                <span>
                  {money(p.amount)} · {dateText(p.created_at)}
                </span>
                {reversing === p.id && order.status !== "delivered" ? (
                  <div className="payment-confirm">
                    <small>
                      Отменить эту оплату? Сумма вернётся в остаток. Деньги
                      покупателю возвращаете вы сами.
                    </small>
                    <Button
                      type="button"
                      variant="danger"
                      busy={busy}
                      onClick={async () => {
                        if (await onReverse(p.id)) {
                          attempt.current = null;
                          setReversing(null);
                        }
                      }}
                    >
                      Да, отменить оплату
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setReversing(null)}
                    >
                      Оставить
                    </Button>
                  </div>
                ) : order.status === "delivered" ? null : (
                  <button
                    type="button"
                    className="text-link"
                    disabled={busy}
                    aria-label={`Отменить оплату ${money(p.amount)}`}
                    onClick={() => setReversing(p.id)}
                  >
                    Отменить оплату
                  </button>
                )}
              </div>
            ))}
            {order.status === "delivered" ? (
              <small className="muted">
                {campaignCompleted
                  ? "Заказ выдан, закупка завершена: оплата больше не меняется."
                  : "Заказ выдан. Чтобы отменить оплату, сначала верните его в состояние «К выдаче» внизу."}
              </small>
            ) : null}
          </div>
        ) : null}
        {order.payment_reported && order.paid < order.total ? (
          <div className="info-banner">
            Клиент сообщил об оплате. Проверьте поступление перед
            подтверждением. Если денег нет, снимите отметку: клиент сможет
            сообщить об оплате ещё раз.
            {onDismissReport ? (
              <div>
                <button
                  type="button"
                  className="text-link"
                  disabled={busy}
                  onClick={() => onDismissReport()}
                >
                  Деньги не пришли, снять отметку
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        {order.paid < order.total && order.status !== "cancelled" ? (
          <form
            className="payment-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || submitting.current) return;
              submitting.current = true;
              setPaying(true);
              if (attempt.current?.amount !== amount)
                attempt.current = { amount, key: crypto.randomUUID() };
              try {
                if (await onPay({ amount, idempotencyKey: attempt.current.key }))
                  attempt.current = null;
              } finally {
                submitting.current = false;
                setPaying(false);
              }
            }}
          >
            <Field label="Подтвердить поступление, ₸">
              <input
                aria-label="Сумма поступившей оплаты"
                type="number"
                min={1}
                max={order.total - order.paid}
                step={1}
                value={amountValue}
                disabled={busy || paying}
                onChange={(e) => setDraft({ paid: order.paid, total: order.total, amount: e.target.value })}
                required
              />
            </Field>
            <Button busy={busy || paying}>
              <Check size={17} />
              Подтвердить оплату
            </Button>
            <small>Отметка фиксирует сверку поступления организатором.</small>
          </form>
        ) : null}
        <OrderCustomerLink orderId={order.id} initialPath={customerPath} />
        <div className="fulfillment">
          <span className="muted">Выполнение заказа</span>
          <strong>{statusLabels[order.status]}</strong>
          <div>
            {nextStatuses[order.status]
              ?.filter((s) => s !== "cancelled")
              .map((s) => (
                <Button
                  key={s}
                  variant="secondary"
                  busy={busy}
                  onClick={() => onStatus(s)}
                >
                  {
                    (
                      {
                        purchased: "Отметить выкуп",
                        received: "Товар получен",
                        ready: "Готов к выдаче",
                        delivered: "Подтвердить выдачу",
                      } as Record<string, string>
                    )[s]
                  }
                  <ArrowRight size={15} />
                </Button>
              ))}
            {nextStatuses[order.status]?.includes("cancelled") &&
            order.paid === 0 &&
            !cancelling ? (
              <Button
                variant="danger"
                busy={busy}
                onClick={() => setCancelling(true)}
              >
                Отменить заказ
              </Button>
            ) : null}
            {nextStatuses[order.status]?.includes("cancelled") &&
            order.paid > 0 ? (
              <small className="muted">
                Чтобы отменить заказ, сначала отмените оплату выше.
              </small>
            ) : null}
          </div>
          {cancelling &&
          nextStatuses[order.status]?.includes("cancelled") &&
          order.paid === 0 ? (
            <div className="payment-confirm" role="group" aria-label="Подтверждение отмены">
              <small>
                Отменить заказ №{order.number}? Покупатель увидит отмену на
                своей странице.
              </small>
              <Button
                variant="danger"
                busy={busy}
                onClick={async () => {
                  if (await onStatus("cancelled")) setCancelling(false);
                }}
              >
                Да, отменить заказ
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setCancelling(false)}
              >
                Не отменять
              </Button>
            </div>
          ) : null}
          {previous ? (
            <button
              type="button"
              className="text-link"
              disabled={busy}
              onClick={() => onStatus(previous)}
            >
              Нажали по ошибке? Вернуть «{statusLabels[previous]}»
            </button>
          ) : null}
        </div>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
export function Customers({
  orders,
  onSelect,
}: {
  orders: Order[];
  onSelect: (o: Order) => void;
}) {
  const [query, setQuery] = useState("");
  const grouped = new Map<
    string,
    { name: string; phone: string; orders: Order[] }
  >();
  for (const o of orders) {
    const c = grouped.get(o.phone) || {
      name: o.customer,
      phone: o.phone,
      orders: [],
    };
    c.orders.push(o);
    grouped.set(o.phone, c);
  }
  const customers = [...grouped.values()].filter((c) =>
    matchesSearch(query, c.phone, c.name),
  );
  return (
    <section className="panel">
      <div className="panel-top">
        <h2>
          Покупатели <span className="count-label">{grouped.size}</span>
        </h2>
        <label className="search">
          <Search size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Имя или телефон"
            aria-label="Найти покупателя"
          />
        </label>
      </div>
      <div className="table-scroll">
        <table className="card-table">
          <thead>
            <tr>
              <th>Покупатель</th>
              <th>Телефон</th>
              <th>Заказов</th>
              <th>Оплачено</th>
              <th>Последний заказ</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c.phone}>
                <td>
                  <div className="customer-cell">
                    <span className="avatar">{initials(c.name)}</span>
                    <strong>{c.name}</strong>
                  </div>
                </td>
                <td data-label="Телефон">+{c.phone}</td>
                <td data-label="Заказов">{c.orders.length}</td>
                <td data-label="Оплачено">{money(c.orders.reduce((s, o) => s + o.paid, 0))}</td>
                <td data-label="Последний заказ">
                  <button
                    className="text-link"
                    onClick={() => onSelect(c.orders[0])}
                  >
                    №{c.orders[0].number}
                    <ChevronRight size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!customers.length ? (
        <Empty
          title={
            grouped.size
              ? "Такого покупателя нет"
              : "Покупатели появятся после первых заказов"
          }
        />
      ) : null}
    </section>
  );
}
