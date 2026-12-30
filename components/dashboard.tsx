"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronRight,
  ClipboardList,
  Clock3,
  Copy,
  ExternalLink,
  HelpCircle,
  Layers3,
  Menu,
  Package,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import {
  Logo,
  Button,
  Modal,
  Field,
  Empty,
  Photo,
  request,
  RequestError,
  dateText,
  deadlineText,
} from "./primitives";
import {
  CampaignForm,
  Customers,
  ManualOrder,
  OrderDetails,
  ProductForm,
  PaymentBadge,
  initials,
} from "./dashboard-forms";
import { collecting, matchesSearch, money, paymentStatus, plural, procurement, statusLabels } from "@/lib/domain";
import type { DashboardData, PaymentReceipt, Product } from "@/lib/domain";
import { LogoutButton, PasswordForm } from "./auth-forms";
import { OrderCustomerLink } from "./order-customer-link";

const views = [
  { id: "orders", label: "Заказы", icon: ClipboardList },
  { id: "campaigns", label: "Закупки", icon: Layers3 },
  { id: "products", label: "Товары", icon: ShoppingBag },
  { id: "procurement", label: "Список на выкуп", icon: Package },
  { id: "customers", label: "Покупатели", icon: Users },
];
const subtitles: Record<string, string> = {
  orders: "Вся закупка перед глазами. Ни один заказ не потеряется.",
  campaigns: "От открытия сбора до последней выдачи.",
  products: "То, что покупатели увидят по вашей ссылке.",
  procurement: "Товары, цвета и размеры — в одном списке поставщику.",
  customers: "Покупатели и история их заказов.",
  settings: "Условия вашей группы и способы получения.",
};
const knownView = (value?: string | null) =>
  value && [...views.map((v) => v.id), "settings"].includes(value)
    ? value
    : "orders";
type FormKind = "campaign" | "product" | "order" | "help" | "start" | null;
type CreatedOrder = { id: string; token: string; number: string };
export function Dashboard({
  initial,
  userName,
  userRole = "organizer",
  initialView,
}: {
  initial: DashboardData | null;
  userName: string;
  userRole?: "admin" | "organizer";
  initialView?: string;
}) {
  const [data, setData] = useState(initial),
    [view, setView] = useState(() => knownView(initialView)),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [campaign, setCampaign] = useState(""),
    [modal, setModal] = useState<FormKind>(null),
    [editing, setEditing] = useState<string | null>(null),
    [confirming, setConfirming] = useState<string | null>(null),
    [sync, setSync] = useState<"ok" | "offline" | "expired">("ok"),
    [now, setNow] = useState(() => Date.now()),
    [selectedId, setSelectedId] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [menu, setMenu] = useState(false),
    [workspaceName, setWorkspaceName] = useState(""),
    [createdOrder, setCreatedOrder] = useState<CreatedOrder | null>(null),
    [receiptOpen, setReceiptOpen] = useState(false);
  const readGeneration = useRef(0);
  const mutationPending = useRef(false);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const noteFailure = useCallback((e: unknown) => {
    if (!(e instanceof RequestError)) return;
    if (e.status === 401) setSync("expired");
    else if (e.status === 0 || e.status >= 500) setSync("offline");
  }, []);
  const refresh = useCallback(async () => {
    const generation = ++readGeneration.current;
    const result = await request<{ data: DashboardData }>("/api/workspace");
    if (generation === readGeneration.current) {
      setData(result.data);
      setSync("ok");
    }
  }, []);
  const hasWorkspace = Boolean(data);
  useEffect(() => {
    if (!hasWorkspace || busy) return;
    const update = () => {
      if (!mutationPending.current) void refresh().catch(noteFailure);
    };
    const timer = setInterval(update, 15000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [hasWorkspace, busy, refresh, noteFailure]);
  const run = async <T,>(
    action: () => Promise<T>,
    message = "Изменения сохранены",
    onCommitted?: (result: T) => void,
  ) => {
    if (mutationPending.current) return false;
    mutationPending.current = true;
    ++readGeneration.current;
    setBusy(true);
    setError("");
    try {
      const result = await action();
      onCommitted?.(result);
      setNotice(message);
      try {
        await refresh();
      } catch (e) {
        noteFailure(e);
        setError("Действие сохранено. Не удалось обновить список — обновите страницу, когда связь восстановится.");
      }
      return true;
    } catch (e) {
      noteFailure(e);
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
      return false;
    } finally {
      mutationPending.current = false;
      setBusy(false);
    }
  };
  const showView = useCallback((value: string) => {
    setView(value);
    setQuery("");
    setFilter("all");
    setMenu(false);
  }, []);
  const changeView = (value: string) => {
    if (value !== view) history.pushState({}, "", `/?view=${value}`);
    showView(value);
  };
  // The Back button returns to the previous section instead of leaving.
  useEffect(() => {
    const back = () =>
      showView(knownView(new URLSearchParams(location.search).get("view")));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [showView]);
  const closeModal = () => {
    if (!busy) {
      setModal(null);
      setError("");
    }
  };
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Скопировано. Можно отправить в WhatsApp.");
    } catch {
      setError(
        "Не удалось скопировать. Скопируйте адрес открытой страницы закупки.",
      );
    }
  };
  if (!data)
    return (
      <main className="welcome">
        <header>
          <Logo />
          <div className="welcome-account">
            {userRole === "admin" ? (
              <a className="text-link" href="/admin">
                <ShieldCheck size={16} />
                Администрирование
              </a>
            ) : (
              <span className="muted">Кабинет организатора</span>
            )}
            <LogoutButton />
          </div>
        </header>
        <div className="welcome-grid">
          <div>
            <span className="eyebrow">Меньше записей. Больше порядка.</span>
            <h1>
              Каждый заказ
              <br />
              на своём месте.
            </h1>
            <p className="lead">
              Собирайте закупку по ссылке, проверяйте оплаты и готовьте выкуп
              без переписывания в тетрадь.
            </p>
            <div className="welcome-benefits">
              <span>
                <Check size={18} /> Клиент выбирает размер и цвет
              </span>
              <span>
                <Check size={18} /> Заказ сразу появляется в кабинете
              </span>
              <span>
                <Check size={18} /> Список поставщику собирается сам
              </span>
            </div>
          </div>
          <section className="onboarding">
            <span className="onboarding-icon">
              <ShoppingBag size={32} />
            </span>
            <h2>Начнём с вашей закупки</h2>
            <p>
              Создайте пространство для своей группы или сначала посмотрите
              пример.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await run(
                  () =>
                    request("/api/workspace", "POST", {
                      name: workspaceName,
                      demo: false,
                    }),
                  "Пространство создано",
                );
              }}
            >
              <Field label="Название группы или магазина">
                <input
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="Например, Доступный шоппинг"
                  minLength={2}
                  maxLength={80}
                  required
                />
              </Field>
              <Button busy={busy} className="full">
                Создать пространство <ArrowRight size={17} />
              </Button>
            </form>
            <div className="or">
              <span />
              или
              <span />
            </div>
            <Button
              variant="secondary"
              className="full"
              busy={busy}
              onClick={() =>
                run(
                  () =>
                    request("/api/workspace", "POST", {
                      name: "Доступный шоппинг",
                      demo: true,
                    }),
                  "Демо открыто",
                )
              }
            >
              <Sparkles size={17} /> Посмотреть на примере
            </Button>
            <small>
              В демо используются вымышленные заказы и тестовые контакты.
            </small>
            {error ? (
              <p role="alert" className="error">
                {error}
              </p>
            ) : null}
          </section>
        </div>
        <footer>ZakupAI · Для организаторов совместных закупок</footer>
      </main>
    );
  const activeOrders = data.orders.filter((o) => o.status !== "cancelled"),
    scoped = campaign
      ? data.orders.filter((o) => o.campaign_id === campaign)
      : data.orders;
  const totals = {
    total: activeOrders.reduce((s, o) => s + o.total, 0),
    paid: activeOrders.reduce((s, o) => s + o.paid, 0),
    unpaid: activeOrders.filter((o) => o.paid < o.total).length,
  };
  const orders = scoped.filter(
    (o) =>
      matchesSearch(
        query,
        o.phone,
        `${o.customer} ${o.number} ${o.items.map((i) => i.name).join(" ")}`,
      ) &&
      (filter === "all" ||
        (filter === "ready" && o.status === "ready") ||
        (o.status !== "cancelled" &&
          // A partly paid order also waits for money, as in the summary.
          (filter === "unpaid"
            ? o.paid < o.total
            : filter === paymentStatus(o.paid, o.total)))),
  );
  // The summary counts all campaigns, so its links show all of them too.
  const showAll = (value: string) => {
    setFilter(value);
    setQuery("");
    setCampaign("");
  };
  const selling = (p: Product) =>
    Boolean(p.active) &&
    data.campaigns.some((c) => c.id === p.campaign_id && collecting(c, now));
  const foundProducts = data.products.filter((p) =>
    p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selected = data.orders.find((o) => o.id === selectedId),
    rows = procurement(data.orders, campaign || undefined),
    openCampaign = data.campaigns.find((c) => collecting(c, now));
  const currentLabel =
    view === "settings" ? "Настройки" : views.find((v) => v.id === view)?.label;
  return (
    <div className="app-shell">
      <aside className={`sidebar ${menu ? "mobile-open" : ""}`}>
        <button
          type="button"
          className="brand-link"
          aria-label="Открыть заказы"
          onClick={() => changeView("orders")}
        >
          <Logo />
        </button>
        <div className="workspace-switch">
          <span className="workspace-avatar">
            {initials(data.workspace.name)}
          </span>
          <div>
            <strong>{data.workspace.name}</strong>
            <small>Организатор закупок</small>
          </div>
        </div>
        <nav aria-label="Основная навигация">
          {views.map((v) => (
            <button
              key={v.id}
              className={`nav-item ${view === v.id ? "active" : ""}`}
              onClick={() => changeView(v.id)}
            >
              <v.icon size={19} />
              {v.label}
              {v.id === "orders" ? (
                <span className="nav-count">{data.orders.length}</span>
              ) : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip">
            <span className="tip-dot" />
            <strong>Группа остаётся в WhatsApp</strong>
            <p>
              Отправьте покупателям ссылку на закупку. Остальное соберётся
              здесь.
            </p>
            {openCampaign ? (
              <button
                onClick={() => copy(`${location.origin}/c/${openCampaign.id}`)}
              >
                Скопировать ссылку <Copy size={14} />
              </button>
            ) : null}
          </div>
          <button
            className={`nav-item ${view === "settings" ? "active" : ""}`}
            onClick={() => changeView("settings")}
          >
            <Settings2 size={19} />
            Настройки
          </button>
          <button className="nav-item" onClick={() => setModal("help")}>
            <HelpCircle size={19} />
            Как это работает
          </button>
          {userRole === "admin" && (
            <a className="nav-item" href="/admin">
              <ShieldCheck size={19} />
              Администрирование
            </a>
          )}
          <div className="profile">
            <span className="avatar">{initials(userName).slice(0, 1)}</span>
            <div>
              <strong>{userName}</strong>
              <small>
                {userRole === "admin" ? "Администратор" : "Организатор"}
              </small>
            </div>
            <LogoutButton compact />
          </div>
        </div>
      </aside>
      {menu ? (
        <button
          className="mobile-shade"
          aria-label="Закрыть меню"
          onClick={() => setMenu(false)}
        />
      ) : null}
      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              aria-label="Открыть меню"
              onClick={() => setMenu(true)}
            >
              <Menu size={21} />
            </button>
            <span>Рабочее пространство</span>
            <ChevronRight size={14} />
            <strong>{currentLabel}</strong>
          </div>
          <div className="topbar-right">
            {sync === "ok" ? <span className="live-dot" /> : null}
            {sync === "ok"
              ? "Данные сохранены"
              : sync === "expired"
                ? "Вход истёк"
                : "Нет связи"}
            <span className="topbar-date">
              {dateText(new Date().toISOString())}
            </span>
          </div>
        </header>
        <main className="dashboard-main">
          {sync !== "ok" ? (
            <div role="status" className="error-banner">
              {sync === "expired" ? (
                <>
                  Вход истёк. На экране старые данные, изменения не сохранятся.
                  <a className="button secondary" href="/login">
                    Войти снова
                  </a>
                </>
              ) : (
                "Нет связи с сервером. На экране старые данные. Обновим их сами, когда связь появится."
              )}
            </div>
          ) : null}
          {data.workspace.is_demo ? (
            <div className="demo-banner">
              <Sparkles size={15} />
              <span>
                Демо-пространство. Заказы и контакты вымышленные — используйте
                тестовые данные.
              </span>
              <Button
                variant="secondary"
                className="demo-leave"
                onClick={() => {
                  setError("");
                  setModal("start");
                }}
              >
                Начать свою закупку
              </Button>
            </div>
          ) : null}
          <div className="page-heading">
            <div>
              <h1>
                {currentLabel}
                <span className="title-dot">.</span>
              </h1>
              <p>{subtitles[view]}</p>
            </div>
            <div className="heading-actions">
              {openCampaign && view === "orders" ? (
                <a
                  className="button secondary"
                  href={`/c/${openCampaign.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ArrowUpRight size={17} />
                  Страница закупки
                </a>
              ) : null}
              {view !== "settings" ? (
                <Button
                  onClick={() => {
                    setError("");
                    setEditing(null);
                    setNow(Date.now());
                    setModal(
                      view === "campaigns"
                        ? "campaign"
                        : view === "products"
                          ? "product"
                          : "order",
                    );
                  }}
                  disabled={view !== "campaigns" && !openCampaign}
                >
                  <Plus size={18} />
                  {view === "campaigns"
                    ? "Новая закупка"
                    : view === "products"
                      ? "Добавить товар"
                      : "Добавить заказ"}
                </Button>
              ) : null}
            </div>
          </div>
          {error && !modal && !selected ? (
            <div role="alert" className="error-banner">
              {error}
              <button
                className="icon-button"
                aria-label="Закрыть ошибку"
                onClick={() => setError("")}
              >
                <X size={16} />
              </button>
            </div>
          ) : null}
          {!openCampaign && view !== "campaigns" && view !== "settings" ? (
            <div className="start-hint" role="note">
              <span>
                {data.campaigns.length
                  ? "Сейчас нет открытой закупки, поэтому товары и заказы не добавить. Создайте новую закупку или продлите прежнюю."
                  : "Начните с закупки: укажите название и срок сбора. После этого можно добавлять товары и заказы."}
              </span>
              <Button
                variant="secondary"
                onClick={() => {
                  changeView("campaigns");
                  if (data.campaigns.length) return;
                  setError("");
                  setEditing(null);
                  setNow(Date.now());
                  setModal("campaign");
                }}
              >
                {data.campaigns.length
                  ? "Перейти к закупкам"
                  : "Создать закупку"}
              </Button>
            </div>
          ) : null}
          {view === "orders" ? (
            <>
              <section className="stats" aria-label="Сводка по заказам">
                <Stat
                  icon={<ClipboardList size={19} />}
                  label="Всего заказов"
                  value={String(activeOrders.length)}
                  detail="Без отменённых"
                />
                <Stat
                  icon={<Wallet size={19} />}
                  label="Сумма заказов"
                  value={money(totals.total)}
                  detail="По всем закупкам"
                />
                <Stat
                  icon={<CheckCheck size={19} />}
                  label="Подтверждено оплат"
                  value={money(totals.paid)}
                  detail={plural(
                    activeOrders.filter((o) => o.paid >= o.total).length,
                    "заказ оплачен полностью",
                    "заказа оплачены полностью",
                    "заказов оплачено полностью",
                  )}
                  green
                />
                <Stat
                  icon={<Clock3 size={19} />}
                  label="Ожидают оплату"
                  value={String(totals.unpaid)}
                  detail={money(totals.total - totals.paid) + " к получению"}
                />
              </section>
              <div className="orders-layout">
                <section className="panel order-panel">
                  <div className="panel-top">
                    <h2>
                      Последние заказы{" "}
                      <span className="count-label">{scoped.length}</span>
                    </h2>
                    <a
                      className="text-link"
                      href={`/api/export${campaign ? `?campaign=${campaign}` : ""}`}
                    >
                      <ArrowDownToLine size={15} />
                      Выгрузить
                    </a>
                  </div>
                  <div className="filter-tabs" aria-label="Фильтр оплаты">
                    {[
                      { id: "all", name: "Все заказы" },
                      { id: "unpaid", name: "Ожидают оплату" },
                      { id: "partial", name: "Частично" },
                      { id: "paid", name: "Оплачены" },
                      { id: "ready", name: "К выдаче" },
                    ].map((f) => (
                      <button
                        key={f.id}
                        onClick={() => setFilter(f.id)}
                        className={filter === f.id ? "selected" : ""}
                      >
                        {f.name}
                      </button>
                    ))}
                  </div>
                  <div className="table-toolbar">
                    <label className="search">
                      <Search size={17} />
                      <input
                        aria-label="Поиск заказов"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Имя, телефон, товар или №"
                      />
                    </label>
                    <label className="campaign-filter">
                      <SlidersHorizontal size={16} />
                      <select
                        aria-label="Фильтр по закупке"
                        value={campaign}
                        onChange={(e) => setCampaign(e.target.value)}
                      >
                        <option value="">Все закупки</option>
                        {data.campaigns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {orders.length ? (
                    <div className="table-scroll">
                      <table className="orders-table">
                        <thead>
                          <tr>
                            <th>Покупатель</th>
                            <th>Заказ</th>
                            <th>Сумма</th>
                            <th>Оплата</th>
                            <th>Дата</th>
                            <th>
                              <span className="sr-only">Открыть</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {orders.map((o, i) => (
                            <tr
                              key={o.id}
                              onClick={() => {
                                setError("");
                                setSelectedId(o.id);
                              }}
                            >
                              <td>
                                <div className="customer-cell">
                                  <span className={`avatar tone-${i % 4}`}>
                                    {initials(o.customer)}
                                  </span>
                                  <div>
                                    <button
                                      className="row-link"
                                      onClick={() => setSelectedId(o.id)}
                                    >
                                      {o.customer}
                                    </button>
                                    <small>№{o.number}</small>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <span className="item-title">
                                  {o.items[0]?.name || "Заказ"}
                                </span>
                                <small>
                                  {o.items[0]?.size},{" "}
                                  {o.items[0]?.color.toLowerCase()} ·{" "}
                                  {o.items.reduce((s, i) => s + i.quantity, 0)}{" "}
                                  шт.
                                  {o.items.length > 1
                                    ? ` · ещё ${o.items.length - 1}`
                                    : ""}
                                </small>
                              </td>
                              <td>
                                <strong className="amount">
                                  {money(o.total)}
                                </strong>
                                {o.status !== "new" ? (
                                  <small>{statusLabels[o.status]}</small>
                                ) : null}
                              </td>
                              <td>
                                <PaymentBadge order={o} />
                                {o.payment_reported && o.paid < o.total ? (
                                  <small className="payment-reported">
                                    Клиент сообщил об оплате
                                  </small>
                                ) : null}
                              </td>
                              <td className="muted date-cell">
                                {dateText(o.created_at)}
                              </td>
                              <td>
                                <ChevronRight size={16} className="muted" />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <Empty
                      title={
                        query || filter !== "all"
                          ? "Заказов по этому фильтру нет"
                          : "Здесь появится первый заказ"
                      }
                    >
                      <p>
                        Добавьте товар в закупку или измените выбранный фильтр.
                      </p>
                    </Empty>
                  )}
                  <div className="table-footer">
                    Показано {orders.length} из{" "}
                    {plural(scoped.length, "заказа", "заказов", "заказов")}
                    {sync === "ok" ? (
                      <span>
                        <span className="live-dot" /> Сохранено в кабинете
                      </span>
                    ) : null}
                  </div>
                </section>
                <aside className="order-aside">
                  <section className="next-step">
                    <span className="section-icon">
                      <CheckCheck size={20} />
                    </span>
                    <h2>Что дальше?</h2>
                    <p>Несколько действий, чтобы закупка двигалась.</p>
                    <button onClick={() => showAll("unpaid")}>
                      <span className="todo-icon amber">
                        <Clock3 size={16} />
                      </span>
                      <span>
                        Проверить оплаты
                        <strong>
                          {plural(
                            totals.unpaid,
                            "заказ ждёт",
                            "заказа ждут",
                            "заказов ждут",
                          )}
                        </strong>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                    <button onClick={() => showAll("ready")}>
                      <span className="todo-icon green">
                        <Package size={16} />
                      </span>
                      <span>
                        Подготовить выдачу
                        <strong>
                          {plural(
                            activeOrders.filter((o) => o.status === "ready")
                              .length,
                            "заказ готов",
                            "заказа готовы",
                            "заказов готовы",
                          )}{" "}
                          к получению
                        </strong>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                    <button onClick={() => changeView("procurement")}>
                      <span className="todo-icon blue">
                        <Layers3 size={16} />
                      </span>
                      <span>
                        Собрать выкуп
                        <strong>
                          {plural(
                            rows.reduce((s, r) => s + r.quantity, 0),
                            "единица",
                            "единицы",
                            "единиц",
                          )}{" "}
                          в новых заказах
                        </strong>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  </section>
                  <section className="mini-procurement">
                    <div className="panel-top">
                      <h2>На выкуп</h2>
                      <button
                        className="icon-button"
                        aria-label="Открыть список на выкуп"
                        onClick={() => changeView("procurement")}
                      >
                        <ArrowUpRight size={17} />
                      </button>
                    </div>
                    {rows.slice(0, 4).map((r) => (
                      <div
                        className="mini-row"
                        key={`${r.productId}-${r.color}-${r.size}`}
                      >
                        <Photo src={r.image} alt={r.name} />
                        <div>
                          <strong>{r.name}</strong>
                          <small>
                            {r.color}, {r.size}
                          </small>
                        </div>
                        <span>
                          {r.quantity}
                          <small>шт.</small>
                        </span>
                      </div>
                    ))}
                    <button
                      className="text-link"
                      onClick={() => changeView("procurement")}
                    >
                      Открыть весь список <ArrowRight size={15} />
                    </button>
                  </section>
                  <div className="quiet-note">
                    <Check size={16} />
                    <p>
                      Каждый размер и цвет считаются отдельно. Заказы больше не
                      нужно переписывать.
                    </p>
                  </div>
                </aside>
              </div>
            </>
          ) : null}
          {view === "campaigns" ? (
            <div className="campaign-grid">
              {data.campaigns.map((c) => {
                const orders = data.orders.filter(
                    (o) => o.campaign_id === c.id && o.status !== "cancelled",
                  ),
                  open = collecting(c, now),
                  // If the deadline passes while asking, the question is withdrawn.
                  step = open ? "close" : "complete",
                  expired = Date.parse(c.closes_at) <= now,
                  changeStatus = async (status: string, message: string) => {
                    await run(
                      () =>
                        request(`/api/campaigns/${c.id}`, "PATCH", { status }),
                      message,
                    );
                    setConfirming(null);
                  };
                return (
                  <section className="panel campaign-card" key={c.id}>
                    <div className="campaign-card-top">
                      <span className="campaign-art">
                        <Layers3 size={27} />
                      </span>
                      <span className={`badge ${open ? "paid" : "neutral"}`}>
                        {open
                          ? "Идёт сбор"
                          : c.status === "completed"
                            ? "Завершена"
                            : "Сбор закрыт"}
                      </span>
                    </div>
                    <h2>{c.name}</h2>
                    <p>{c.supplier || "Поставщик не указан"}</p>
                    <div className="campaign-facts">
                      <span>
                        Завершение сбора<strong>{deadlineText(c.closes_at)}</strong>
                      </span>
                      <span>
                        Заказов<strong>{orders.length}</strong>
                      </span>
                      <span>
                        Сумма
                        <strong>
                          {money(orders.reduce((s, o) => s + o.total, 0))}
                        </strong>
                      </span>
                    </div>
                    <div className="campaign-actions">
                      <a
                        className="button secondary"
                        href={`/c/${c.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Страница <ExternalLink size={15} />
                      </a>
                      <button
                        className="icon-button"
                        aria-label={`Скопировать ссылку на ${c.name}`}
                        onClick={() => copy(`${location.origin}/c/${c.id}`)}
                      >
                        <Copy size={17} />
                      </button>
                      {c.status !== "completed" ? (
                        <button
                          className="icon-button"
                          aria-label={`Изменить закупку ${c.name}`}
                          title="Изменить название и срок"
                          onClick={() => {
                            setError("");
                            setEditing(c.id);
                            setModal("campaign");
                          }}
                        >
                          <Pencil size={17} />
                        </button>
                      ) : null}
                      <Button
                        variant="ghost"
                        busy={busy}
                        disabled={c.status === "completed"}
                        onClick={() => setConfirming(`${step}:${c.id}`)}
                      >
                        {open
                          ? "Закрыть сбор"
                          : c.status === "completed"
                            ? "Завершена"
                            : "Завершить"}
                      </Button>
                    </div>
                    {c.status === "closed" && !expired ? (
                      <Button
                        variant="secondary"
                        className="full campaign-reopen"
                        busy={busy}
                        onClick={() => changeStatus("open", "Сбор снова открыт")}
                      >
                        Открыть сбор снова
                      </Button>
                    ) : null}
                    {c.status !== "completed" && expired ? (
                      <p className="muted small-text">
                        Срок сбора истёк. Чтобы принимать заказы дальше, измените
                        срок{c.status === "closed" ? " и откройте сбор снова" : ""}.
                      </p>
                    ) : null}
                    {confirming === `${step}:${c.id}` && c.status !== "completed" ? (
                      <div className="campaign-confirm" role="group" aria-label="Подтверждение">
                        <small>
                          {open
                            ? "Закрыть сбор? Покупатели не смогут оформлять заказы, пока вы не откроете его снова."
                            : "Завершить закупку? Вернуть её в работу будет нельзя."}
                        </small>
                        <Button
                          variant="danger"
                          busy={busy}
                          onClick={() =>
                            open
                              ? changeStatus("closed", "Сбор закрыт")
                              : changeStatus("completed", "Закупка завершена")
                          }
                        >
                          {open ? "Да, закрыть" : "Да, завершить"}
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setConfirming(null)}
                        >
                          Оставить
                        </Button>
                      </div>
                    ) : null}
                  </section>
                );
              })}
              {!data.campaigns.length ? (
                <Empty title="Создайте первую закупку">
                  <p>Укажите название и срок сбора, затем добавьте товары.</p>
                </Empty>
              ) : null}
            </div>
          ) : null}
          {view === "products" ? (
            <>
              <div className="table-toolbar standalone">
                <label className="search">
                  <Search size={17} />
                  <input
                    aria-label="Поиск товаров"
                    placeholder="Найти товар"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              </div>
              <div className="product-grid">
                {foundProducts.map((p) => (
                    <section
                      className={`catalog-card ${!p.active ? "inactive" : ""}`}
                      key={p.id}
                    >
                      <div className="catalog-image">
                        <Photo src={p.image} alt={p.name} />
                        <span className={`badge ${selling(p) ? "paid" : "neutral"}`}>
                          {!p.active
                            ? "Скрыт"
                            : selling(p)
                              ? "Принимает заказы"
                              : "Сбор закрыт"}
                        </span>
                      </div>
                      <div className="catalog-info">
                        <small>
                          {
                            data.campaigns.find((c) => c.id === p.campaign_id)
                              ?.name
                          }
                        </small>
                        <h2>{p.name}</h2>
                        <strong className="product-price">
                          {money(p.price)}
                        </strong>
                        <p>{p.sizes.join(" / ")}</p>
                        <p className="muted">{p.colors.join(", ")}</p>
                        <div className="catalog-actions">
                          <Button
                            variant="secondary"
                            onClick={() =>
                              copy(
                                `${p.name}\n${money(p.price)}\nРазмеры: ${p.sizes.join(", ")}\nЗаказать: ${location.origin}/c/${p.campaign_id}?product=${p.id}`,
                              )
                            }
                          >
                            <Copy size={15} />
                            Для WhatsApp
                          </Button>
                          <button
                            className="text-link"
                            disabled={busy}
                            onClick={() =>
                              run(
                                () =>
                                  request(`/api/products/${p.id}`, "PATCH", {
                                    active: !p.active,
                                  }),
                                p.active ? "Товар скрыт" : "Товар доступен",
                              )
                            }
                          >
                            {p.active ? "Скрыть" : "Показать"}
                          </button>
                          <button
                            className="text-link"
                            aria-label={`Изменить товар ${p.name}`}
                            onClick={() => {
                              setError("");
                              setEditing(p.id);
                              setModal("product");
                            }}
                          >
                            Изменить
                          </button>
                        </div>
                      </div>
                    </section>
                  ))}
              </div>
              {!data.products.length ? (
                <Empty title="Добавьте первый товар">
                  <p>Покупатель сможет выбрать его по ссылке на закупку.</p>
                </Empty>
              ) : !foundProducts.length ? (
                <Empty title="Такого товара нет">
                  <p>Проверьте название в поиске.</p>
                </Empty>
              ) : null}
            </>
          ) : null}
          {view === "procurement" ? (
            <section className="panel">
              <div className="panel-top">
                <div>
                  <h2>Сводка по вариантам</h2>
                  <p className="muted small-text">
                    Только новые заказы. После отметки «Выкуплен» заказ уходит
                    из списка. Частичная оплата не входит в колонку «Оплачено».
                  </p>
                </div>
                <a
                  className="button secondary"
                  href={`/api/export?type=procurement${campaign ? `&campaign=${campaign}` : ""}`}
                >
                  <ArrowDownToLine size={16} />
                  Скачать CSV
                </a>
              </div>
              <div className="table-toolbar">
                <label className="campaign-filter">
                  <Layers3 size={16} />
                  <select
                    aria-label="Выбрать закупку для выкупа"
                    value={campaign}
                    onChange={(e) => setCampaign(e.target.value)}
                  >
                    <option value="">Все закупки</option>
                    {data.campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="muted">
                  {plural(
                    rows.reduce((s, r) => s + r.quantity, 0),
                    "единица товара",
                    "единицы товара",
                    "единиц товара",
                  )}
                </span>
              </div>
              {rows.length ? (
                <div className="table-scroll">
                  <table className="card-table">
                    <thead>
                      <tr>
                        <th>Товар</th>
                        <th>Цвет</th>
                        <th>Размер</th>
                        <th>Заказано</th>
                        <th>Оплачено полностью</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={`${r.productId}-${r.color}-${r.size}`}>
                          <td>
                            <div className="product-cell">
                              <Photo src={r.image} alt={r.name} />
                              <strong>{r.name}</strong>
                            </div>
                          </td>
                          <td data-label="Цвет">{r.color}</td>
                          <td data-label="Размер">
                            <span className="size-label">{r.size}</span>
                          </td>
                          <td data-label="Заказано">{r.quantity} шт.</td>
                          <td className="green-text" data-label="Оплачено полностью">{r.paidQuantity} шт.</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="Пока нечего выкупать" />
              )}
            </section>
          ) : null}
          {view === "customers" ? (
            <Customers
              orders={data.orders}
              onSelect={(o) => setSelectedId(o.id)}
            />
          ) : null}
          {view === "settings" ? (
            <>
            <section className="panel settings-panel">
              <div className="panel-top">
                <h2>Ваше рабочее пространство</h2>
              </div>
              <form
                key={
                  data.workspace.name +
                  data.workspace.pickup +
                  data.workspace.kaspi_url
                }
                className="settings-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  await run(() =>
                    request("/api/workspace", "PATCH", {
                      name: f.get("name"),
                      pickup: f.get("pickup"),
                      kaspiUrl: f.get("kaspiUrl"),
                    }),
                  );
                }}
              >
                <Field label="Название группы">
                  <input
                    name="name"
                    defaultValue={data.workspace.name}
                    required
                    maxLength={80}
                  />
                </Field>
                <Field label="Место и условия выдачи">
                  <textarea
                    name="pickup"
                    defaultValue={data.workspace.pickup}
                    required
                    maxLength={300}
                    rows={3}
                  />
                </Field>
                <Field
                  label="Ссылка на оплату Kaspi Pay"
                  hint="Необязательно. Ссылка вашей точки продаж. Поступление оплаты подтверждает организатор."
                >
                  <input
                    name="kaspiUrl"
                    type="url"
                    defaultValue={data.workspace.kaspi_url}
                    placeholder="https://pay.kaspi.kz/pay/…"
                  />
                </Field>
                <Button busy={busy}>Сохранить настройки</Button>
              </form>
            </section>
              <section className="panel settings-panel">
                <div className="panel-top">
                  <h2>Пароль для входа</h2>
                </div>
                <PasswordForm className="settings-form" />
              </section>
            </>
          ) : null}
        </main>
        <footer className="app-footer">
          <span>zakupai.</span>Порядок в каждой закупке.
        </footer>
      </div>
      {notice ? (
        <div className="toast" role="status">
          <Check size={18} />
          {notice}
        </div>
      ) : null}
      {modal === "campaign" ? (
        <CampaignForm
          key={editing || "new"}
          campaign={data.campaigns.find((c) => c.id === editing)}
          now={now}
          busy={busy}
          error={error}
          onClose={closeModal}
          onSubmit={async (d) => {
            if (
              await run(
                () =>
                  editing
                    ? request(`/api/campaigns/${editing}`, "PATCH", d)
                    : request("/api/campaigns", "POST", d),
                editing ? "Закупка изменена" : "Закупка создана",
              )
            )
              setModal(null);
          }}
        />
      ) : null}
      {modal === "product" ? (
        <ProductForm
          key={editing || "new"}
          data={data}
          now={now}
          product={data.products.find((p) => p.id === editing)}
          busy={busy}
          error={error}
          onClose={closeModal}
          onSubmit={async (d) => {
            if (
              await run(
                () =>
                  editing
                    ? request(`/api/products/${editing}`, "PATCH", d)
                    : request("/api/products", "POST", d),
                editing ? "Товар изменён" : "Товар добавлен",
              )
            )
              setModal(null);
          }}
        />
      ) : null}
      {modal === "order" ? (
        <ManualOrder
          data={data}
          now={now}
          busy={busy}
          error={error}
          onClose={closeModal}
          onSubmit={async (d) => {
            if (
              await run(
                () => request<CreatedOrder>("/api/orders", "POST", d),
                "Заказ добавлен",
                (result) => {
                  setCreatedOrder(result);
                  setReceiptOpen(true);
                  setModal(null);
                },
              )
            )
              setModal(null);
          }}
        />
      ) : null}
      {modal === "start" ? (
        <Modal title="Начать свою закупку" onClose={closeModal}>
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = new FormData(e.currentTarget).get("name");
              if (
                await run(
                  () => request("/api/workspace/start", "POST", { name }),
                  "Кабинет готов к работе",
                )
              ) {
                setModal(null);
                setCampaign("");
                changeView("campaigns");
              }
            }}
          >
            <p>
              Заказы, товары и закупка из примера удалятся, вернуть их будет
              нельзя. То, что вы добавили сами, останется. Пометка «Демо»
              исчезнет и у покупателей.
            </p>
            <Field label="Название вашей группы или магазина">
              <input
                name="name"
                placeholder="Например, Доступный шоппинг"
                required
                maxLength={80}
              />
            </Field>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <Button busy={busy} className="full">
              Удалить пример и начать
            </Button>
          </form>
        </Modal>
      ) : null}
      {modal === "help" ? (
        <Modal title="Как провести первую закупку" onClose={closeModal}>
          <div className="help-content">
            <ol>
              <li>
                <strong>Откройте закупку</strong>
                <p>Укажите название и дату окончания сбора.</p>
              </li>
              <li>
                <strong>Добавьте товары</strong>
                <p>Заполните цену, доступные размеры и цвета.</p>
              </li>
              <li>
                <strong>Отправьте ссылку в WhatsApp</strong>
                <p>Покупатели оформят заказы, и они появятся в кабинете.</p>
              </li>
              <li>
                <strong>Проверьте оплаты и подготовьте выкуп</strong>
                <p>
                  Подтверждайте поступления после сверки. Скачайте сводку по
                  вариантам.
                </p>
              </li>
            </ol>
          </div>
        </Modal>
      ) : null}
      {receiptOpen && createdOrder ? (
        <Modal title={`Заказ №${createdOrder.number} добавлен`} onClose={() => {
          if (!busy) setReceiptOpen(false);
        }}>
          <div className="modal-form">
            <p>Отправьте покупателю персональную ссылку на его заказ.</p>
            <OrderCustomerLink orderId={createdOrder.id} initialPath={`/order/${createdOrder.token}`} />
            {error ? <p className="error" role="alert">{error}</p> : null}
            <Button type="button" busy={busy} onClick={() => setReceiptOpen(false)}>Готово</Button>
          </div>
        </Modal>
      ) : null}
      {selected ? (
        <OrderDetails
          key={selected.id}
          order={selected}
          campaignName={
            data.campaigns.find((c) => c.id === selected.campaign_id)?.name ||
            ""
          }
          campaignCompleted={
            data.campaigns.find((c) => c.id === selected.campaign_id)
              ?.status === "completed"
          }
          onClose={() => {
            if (!busy) {
              setSelectedId(null);
              setError("");
            }
          }}
          busy={busy}
          error={error}
          customerPath={createdOrder?.id === selected.id ? `/order/${createdOrder.token}` : undefined}
          onPay={(d) =>
            run(
              () => request<PaymentReceipt>(`/api/orders/${selected.id}/payments`, "POST", d),
              "Оплата подтверждена",
              (receipt) => setData((current) => current ? {
                ...current,
                orders: current.orders.map((order) => order.id === receipt.orderId
                  ? { ...order, paid: Math.max(order.paid, receipt.paid), payment_reported: 0 } : order),
              } : current),
            )
          }
          onReverse={(paymentId) =>
            run(
              () => request<{ orderId: string; paid: number }>(`/api/orders/${selected.id}/payments/${paymentId}`, "DELETE"),
              "Оплата отменена",
              (result) => setData((current) => current ? {
                ...current,
                orders: current.orders.map((order) => order.id === result.orderId
                  ? { ...order, paid: result.paid, payments: order.payments?.filter((p) => p.id !== paymentId) } : order),
              } : current),
            )
          }
          onDismissReport={() =>
            run(
              () => request(`/api/orders/${selected.id}/payment-report`, "DELETE"),
              "Отметка об оплате снята",
            )
          }
          onStatus={(status) =>
            run(
              () =>
                request(`/api/orders/${selected.id}`, "PATCH", {
                  status,
                  expectedStatus: selected.status,
                }),
              "Состояние заказа обновлено",
            )
          }
        />
      ) : null}
    </div>
  );
}
function Stat({
  icon,
  label,
  value,
  detail,
  green = false,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail: string;
  green?: boolean;
}) {
  return (
    <div className={`stat ${green ? "stat-green" : ""}`}>
      <div className="stat-label">
        {label}
        {icon}
      </div>
      <strong>{value}</strong>
      <small>
        {green ? <span className="live-dot" /> : null}
        {detail}
      </small>
    </div>
  );
}
