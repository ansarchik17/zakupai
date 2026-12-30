"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Mail,
  Plus,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import type { AdminOverview } from "@/lib/auth-repository";
import {
  Button,
  Empty,
  Field,
  Logo,
  Modal,
  RequestError,
  dateText,
  request,
} from "./primitives";
import type { MailSetup } from "@/lib/mail";
import { LogoutButton, PasswordForm } from "./auth-forms";

type LinkResult = {
  url: string;
  expiresAt: string;
  delivery: string;
  problem?: string;
};
export function AdminDashboard({
  initial,
  userName,
  mailSetup,
}: {
  initial: AdminOverview;
  userName: string;
  mailSetup: MailSetup;
}) {
  const mailReady = mailSetup === "ready";
  const [data, setData] = useState(initial),
    [view, setView] = useState("organizers"),
    [query, setQuery] = useState(""),
    [modal, setModal] = useState(false),
    [passwordOpen, setPasswordOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [expired, setExpired] = useState(false),
    [notice, setNotice] = useState(""),
    [disabling, setDisabling] = useState<{ id: string; name: string } | null>(
      null,
    ),
    [link, setLink] = useState<LinkResult | null>(null),
    [copied, setCopied] = useState(false),
    [clock, setClock] = useState(() => Date.now());
  const organizers = data.users.filter((u) => u.role === "organizer"),
    matches = (item: { name: string; email: string }) =>
      `${item.name} ${item.email}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    foundOrganizers = organizers.filter(matches),
    foundInvitations = data.invitations.filter(matches),
    pending = data.invitations.filter(
      (i) =>
        !i.accepted_at && !i.revoked_at && Date.parse(i.expires_at) > clock,
    );
  // An answer requested before a newer change must not bring back old data.
  const generation = useRef(0);
  const noteExpired = useCallback((e: unknown) => {
    if (!(e instanceof RequestError) || e.status !== 401) return;
    setExpired(true);
  }, []);
  const refresh = useCallback(async () => {
    const mine = ++generation.current;
    const result = await request<AdminOverview>("/api/admin");
    if (mine !== generation.current) return;
    setData(result);
    setExpired(false);
    setClock(Date.now());
  }, []);
  useEffect(() => {
    if (busy) return;
    const update = () => void refresh().catch(noteExpired);
    const timer = setInterval(() => {
      if (!document.hidden) update();
    }, 30000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [busy, refresh, noteExpired]);
  const run = async (action: () => Promise<unknown>) => {
    ++generation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
    } catch (e) {
      noteExpired(e);
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие",
      );
    } finally {
      setBusy(false);
    }
  };
  const setAccess = (id: string, active: boolean) =>
    run(() => request(`/api/admin/users/${id}`, "PATCH", { active }));
  const showLink = (result: LinkResult) => {
    setLink(result);
    setCopied(false);
  };
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <Logo />
        <div className="admin-role">
          <ShieldCheck size={17} />
          Администратор
        </div>
        <nav aria-label="Администрирование">
          <button
            className={`nav-item ${view === "organizers" ? "active" : ""}`}
            onClick={() => setView("organizers")}
          >
            <Users size={19} />
            Организаторы<span className="nav-count">{organizers.length}</span>
          </button>
          <button
            className={`nav-item ${view === "invitations" ? "active" : ""}`}
            onClick={() => setView("invitations")}
          >
            <Mail size={19} />
            Приглашения<span className="nav-count">{pending.length}</span>
          </button>
        </nav>
        <div className="admin-sidebar-bottom">
          <Link className="nav-item" href="/">
            <ArrowRight size={18} />
            Мои закупки
          </Link>
          <div className="admin-profile">
            <strong>{userName}</strong>
            <small>Управление ZakupAI</small>
            <Button variant="ghost" onClick={() => setPasswordOpen(true)}>
              <KeyRound size={17} />
              Сменить пароль
            </Button>
            <LogoutButton />
          </div>
        </div>
      </aside>
      <main className="admin-main">
        <header className="admin-topbar">
          <span>Управление сервисом</span>
          <span>
            <ShieldCheck size={15} /> Только для администратора
          </span>
        </header>
        <div className="admin-content">
          <div className="page-heading">
            <div>
              <span className="eyebrow">ZakupAI / Администрирование</span>
              <h1>
                {view === "organizers" ? "Организаторы" : "Приглашения"}
                <span className="title-dot">.</span>
              </h1>
              <p>
                Приглашайте организаторов и управляйте доступом к их кабинетам.
              </p>
            </div>
            <Button
              disabled={!mailReady}
              onClick={() => {
                setModal(true);
                setError("");
              }}
            >
              <Plus size={18} />
              Пригласить организатора
            </Button>
          </div>
          <section className="stats admin-stats" aria-label="Сводка">
            <div className="stat">
              <div className="stat-label">
                Всего организаторов
                <Users size={19} />
              </div>
              <strong>{organizers.length}</strong>
              <small>Отдельные рабочие пространства</small>
            </div>
            <div className="stat">
              <div className="stat-label">
                Активные кабинеты
                <ShieldCheck size={19} />
              </div>
              <strong>
                {organizers.filter((u) => u.status === "active").length}
              </strong>
              <small>Доступ к заказам открыт</small>
            </div>
            <div className="stat">
              <div className="stat-label">
                Ожидают приглашения
                <Mail size={19} />
              </div>
              <strong>{pending.length}</strong>
              <small>Ссылки действуют 24 часа</small>
            </div>
          </section>
          {!mailReady && (
            <div className="info-banner admin-mail-note">
              <Mail size={19} />
              <div>
                <strong>
                  {mailSetup === "no_mail"
                    ? "Почта пока не подключена"
                    : "Коды подтверждения не работают"}
                </strong>
                <p>
                  {mailSetup === "no_mail"
                    ? "Для приглашений и восстановления паролей подключите отправку писем. Организатор должен подтвердить свой email кодом — одной ссылки для создания аккаунта недостаточно."
                    : "Письма отправляются, но организатор не сможет получить код и создать кабинет. Задайте в настройках сервера EMAIL_CODE_SECRET: 64 символа, только цифры и буквы от a до f."}
                </p>
              </div>
            </div>
          )}
          {mailSetup !== "no_mail" && (
            <div className="admin-mail-check">
              <Mail size={17} />
              <span>
                Проверьте почту до первого приглашения: пробное письмо придёт
                на адрес, с которого сайт отправляет письма.
              </span>
              <Button
                variant="secondary"
                busy={busy}
                onClick={() =>
                  run(async () => {
                    const { to } = await request<{ to: string }>(
                      "/api/admin/mail/test",
                      "POST",
                    );
                    setNotice(
                      `Почта работает. Письмо отправлено на ${to}, проверьте входящие.`,
                    );
                  })
                }
              >
                Отправить проверочное письмо
              </Button>
            </div>
          )}
          {expired && (
            <div className="error-banner" role="status">
              Вход истёк. На экране старые данные, изменения не сохранятся.
              <a className="button secondary" href="/login">
                Войти снова
              </a>
            </div>
          )}
          {error && !expired && (
            <div className="error-banner" role="alert">
              {error}
              <button
                className="icon-button"
                aria-label="Закрыть ошибку"
                onClick={() => setError("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {notice && (
            <div
              className="info-banner"
              role="status"
              style={{ marginBottom: 20 }}
            >
              {notice}
            </div>
          )}
          <section className="panel">
            <div className="panel-top">
              <h2>
                {view === "organizers"
                  ? "Кабинеты организаторов"
                  : "История приглашений"}
              </h2>
              <label className="search">
                <Search size={17} />
                <input
                  aria-label="Поиск по имени или email"
                  placeholder="Имя или email"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            </div>
            {view === "organizers" ? (
              organizers.length && !foundOrganizers.length ? (
                <Empty title="Никого не нашли">
                  <p>Проверьте имя или email в поиске.</p>
                </Empty>
              ) : organizers.length ? (
                <div className="table-scroll">
                  <table className="admin-table card-table">
                    <thead>
                      <tr>
                        <th>Организатор</th>
                        <th>Рабочее пространство</th>
                        <th>Закупки / заказы</th>
                        <th>Доступ</th>
                        <th>Последний вход</th>
                        <th>Управление</th>
                      </tr>
                    </thead>
                    <tbody>
                      {foundOrganizers.map((u) => (
                          <tr key={u.id}>
                            <td>
                              <strong>{u.name}</strong>
                              <small>{u.email}</small>
                            </td>
                            <td data-label="Рабочее пространство">{u.workspace_name || "Ещё не создано"}</td>
                            <td data-label="Закупки / заказы">
                              {u.campaigns} / {u.orders}
                            </td>
                            <td data-label="Доступ">
                              <span
                                className={`badge ${u.status === "active" ? "paid" : "neutral"}`}
                              >
                                {u.status === "active" ? "Активен" : "Отключён"}
                              </span>
                            </td>
                            <td data-label="Последний вход">
                              {u.last_login_at
                                ? dateText(u.last_login_at)
                                : "Ещё не входил"}
                            </td>
                            <td>
                              <div className="admin-row-actions">
                                <Button
                                  variant="ghost"
                                  busy={busy}
                                  onClick={() => {
                                    if (u.status === "active") {
                                      setError("");
                                      setDisabling(u);
                                    } else void setAccess(u.id, true);
                                  }}
                                >
                                  {u.status === "active"
                                    ? "Отключить"
                                    : "Включить"}
                                </Button>
                                <button
                                  className="icon-button"
                                  aria-label={`Отправить письмо восстановления ${u.name}`}
                                  title={
                                    mailReady
                                      ? "Письмо придёт только владельцу аккаунта"
                                      : "Для восстановления пароля подключите почту"
                                  }
                                  disabled={
                                    busy ||
                                    u.status !== "active" ||
                                    !mailReady
                                  }
                                  onClick={() =>
                                    run(async () => {
                                      await request(
                                        `/api/admin/users/${u.id}/reset`,
                                        "POST",
                                      );
                                      setNotice(
                                        `Письмо для восстановления пароля отправлено на ${u.email}. Организатор самостоятельно задаст новый пароль.`,
                                      );
                                    })
                                  }
                                >
                                  <KeyRound size={17} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="Пригласите первого организатора">
                  <p>
                    Он задаст свой пароль и получит отдельное пространство для
                    закупок.
                  </p>
                  <Button
                    disabled={!mailReady}
                    onClick={() => setModal(true)}
                  >
                    <Plus size={17} />
                    Создать приглашение
                  </Button>
                </Empty>
              )
            ) : data.invitations.length && !foundInvitations.length ? (
              <Empty title="Никого не нашли">
                <p>Проверьте имя или email в поиске.</p>
              </Empty>
            ) : data.invitations.length ? (
              <div className="table-scroll">
                <table className="admin-table card-table">
                  <thead>
                    <tr>
                      <th>Кому</th>
                      <th>Группа</th>
                      <th>Состояние</th>
                      <th>Письмо</th>
                      <th>Срок ссылки</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {foundInvitations.map((i) => {
                        const active =
                          !i.accepted_at &&
                          !i.revoked_at &&
                          Date.parse(i.expires_at) > clock;
                        return (
                          <tr key={i.id}>
                            <td>
                              <strong>{i.name}</strong>
                              <small>{i.email}</small>
                            </td>
                            <td data-label="Группа">{i.workspace_name}</td>
                            <td data-label="Состояние">
                              <span
                                className={`badge ${i.accepted_at ? "paid" : active ? "partial" : "neutral"}`}
                              >
                                {i.accepted_at
                                  ? "Принято"
                                  : i.revoked_at
                                    ? "Отозвано"
                                    : active
                                      ? "Ожидает"
                                      : "Истекло"}
                              </span>
                            </td>
                            <td data-label="Письмо">
                              {i.delivery_status === "sent"
                                ? "Отправлено"
                                : i.delivery_status === "failed"
                                  ? "Ошибка отправки"
                                  : "Не отправлялось"}
                            </td>
                            <td data-label="Срок ссылки">
                              {new Date(i.expires_at).toLocaleString("ru-KZ", {
                                timeZone: "Asia/Almaty",
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </td>
                            <td>
                              {active && (
                                <Button
                                  variant="ghost"
                                  busy={busy}
                                  onClick={() =>
                                    run(() =>
                                      request(
                                        `/api/admin/invitations/${i.id}`,
                                        "DELETE",
                                      ),
                                    )
                                  }
                                >
                                  Отозвать
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="Приглашений пока нет">
                <p>
                  Начните с организатора, с которым планируете первую закупку.
                </p>
              </Empty>
            )}
          </section>
          <p className="admin-footnote">
            <ShieldCheck size={15} /> Организаторы видят только свои закупки.
            Покупателям регистрация не нужна.
          </p>
        </div>
      </main>
      {modal && (
        <Modal
          guard
          title="Пригласить организатора"
          onClose={() => {
            if (!busy) setModal(false);
          }}
        >
          <form
            className="modal-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const form = new FormData(e.currentTarget);
              await run(async () => {
                const result = await request<LinkResult>(
                  "/api/admin/invitations",
                  "POST",
                  {
                    name: form.get("name"),
                    email: form.get("email"),
                    workspaceName: form.get("workspaceName"),
                    sendEmail: true,
                  },
                );
                setModal(false);
                setView("invitations");
                showLink(result);
              });
            }}
          >
            <p className="muted">
              Организатор получит собственный кабинет и самостоятельно задаст
              пароль.
            </p>
            <Field label="Имя организатора">
              <input
                name="name"
                required
                minLength={2}
                maxLength={80}
                autoComplete="name"
              />
            </Field>
            <Field label="Email">
              <input
                name="email"
                type="email"
                required
                maxLength={254}
                autoComplete="email"
              />
            </Field>
            <Field label="Название группы или магазина">
              <input
                name="workspaceName"
                required
                minLength={2}
                maxLength={80}
                placeholder="Например, Доступный шоппинг"
              />
            </Field>
            <p className="muted small-text">
              Приглашение придёт на указанный email. Для создания кабинета
              организатору понадобится код из отдельного письма.
            </p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <Button className="full" busy={busy}>
              Создать приглашение
              <ArrowRight size={17} />
            </Button>
          </form>
        </Modal>
      )}
      {disabling && (
        <Modal
          title={`Отключить: ${disabling.name}?`}
          onClose={() => {
            if (!busy) setDisabling(null);
          }}
        >
          <div className="modal-form">
            <p>
              Организатор сразу выйдет из кабинета, а его закупки перестанут
              принимать заказы. Данные сохранятся, доступ можно включить снова.
            </p>
            <div className="payment-confirm">
              <Button
                variant="danger"
                busy={busy}
                onClick={async () => {
                  await setAccess(disabling.id, false);
                  setDisabling(null);
                }}
              >
                Да, отключить
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setDisabling(null)}
              >
                Не отключать
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {passwordOpen && (
        <Modal title="Сменить пароль" onClose={() => setPasswordOpen(false)}>
          <PasswordForm className="modal-form" />
        </Modal>
      )}
      {link && (
        <Modal
          title={
            link.delivery === "failed"
              ? "Письмо не отправилось"
              : "Приглашение готово"
          }
          onClose={() => setLink(null)}
        >
          <div className="modal-form">
            <div
              className={
                link.delivery === "failed" ? "error-banner" : "info-banner"
              }
            >
              {link.delivery === "sent"
                ? "Письмо отправлено. Ссылку также можно скопировать."
                : `${link.problem || "Не удалось отправить письмо."} Код для создания кабинета тоже приходит по почте, поэтому сначала исправьте отправку. После этого передайте ссылку организатору или пригласите его ещё раз.`}
            </div>
            <Field label="Одноразовая ссылка">
              <textarea
                value={link.url}
                readOnly
                rows={3}
                onFocus={(e) => e.target.select()}
              />
            </Field>
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link.url);
                  setCopied(true);
                } catch {
                  setError("Выделите и скопируйте ссылку вручную.");
                }
              }}
            >
              {copied ? <Check size={17} /> : <Copy size={17} />}
              {copied ? "Скопировано" : "Скопировать ссылку"}
            </Button>
            <p className="muted small-text">
              Ссылка действует 24 часа и показывается только сейчас. Новое
              приглашение на тот же email отменит предыдущее.
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
