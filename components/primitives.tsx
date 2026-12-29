"use client";
import { useEffect, useRef, useState } from "react";
import { ShoppingBag, X, LoaderCircle } from "lucide-react";
import type { ReactNode, ButtonHTMLAttributes } from "react";

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand ${small ? "small" : ""}`}>
      <span className="brand-icon">
        <ShoppingBag size={22} strokeWidth={2} />
      </span>
      <span>
        zakupai<span className="brand-dot">.</span>
      </span>
    </span>
  );
}
export function Button({
  children,
  busy = false,
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  variant?: string;
}) {
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      className={`button ${variant} ${className}`}
    >
      {busy ? <LoaderCircle size={17} className="spin" /> : null}
      {children}
    </button>
  );
}
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  guard = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Entry forms: an accidental tap or Esc must not lose what was typed. */
  guard?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const edited = useRef(false),
    pressedOutside = useRef(false);
  const [asking, setAsking] = useState(false);
  const dismiss = () => {
    if (guard && edited.current) setAsking(true);
    else onClose();
  };
  const outside = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  };
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "wide" : ""}`}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onInput={() => {
        edited.current = true;
      }}
      onClose={(e) => {
        // Browsers force-close a dialog on repeated Esc even when the window
        // must stay open while saving. While it is mounted, show it again.
        if (e.target === e.currentTarget && !e.currentTarget.open)
          e.currentTarget.showModal();
      }}
      // Selecting text can end outside the window: that is not a tap outside.
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget && outside(e);
      }}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          pressedOutside.current &&
          outside(e)
        )
          dismiss();
      }}
      aria-label={title}
    >
      <div className="modal-header">
        <h2>{title}</h2>
        <button
          className="icon-button"
          aria-label="Закрыть окно"
          onClick={onClose}
        >
          <X size={20} />
        </button>
        {asking ? (
          <div className="modal-guard" role="alert">
            <span>Закрыть? Введённые данные не сохранятся.</span>
            <Button type="button" variant="danger" onClick={onClose}>
              Закрыть
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setAsking(false)}
            >
              Продолжить
            </Button>
          </div>
        ) : null}
      </div>
      {children}
    </dialog>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <ShoppingBag size={32} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}
export function Photo({
  src,
  alt,
  className = "",
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  return src ? (
    <img
      className={`product-photo ${className}`}
      src={src}
      alt={alt}
      loading="lazy"
      onError={(e) => {
        e.currentTarget.style.visibility = "hidden";
      }}
    />
  ) : (
    <span className={`photo-placeholder ${className}`}>
      <ShoppingBag size={24} />
    </span>
  );
}
/** `status` is the HTTP code, or 0 when the server was not reached. */
export class RequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
export async function request<T = Record<string, unknown>>(
  url: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: data ? { "Content-Type": "application/json" } : undefined,
      body: data ? JSON.stringify(data) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new RequestError(
      "Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.",
      0,
    );
  }
  // An error page from the hosting is not JSON.
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok || result === null)
    throw new RequestError(
      result && typeof result === "object" && "error" in result
        ? String(result.error)
        : "Не удалось выполнить действие. Попробуйте ещё раз.",
      response.status,
    );
  return result as T;
}
export const dateText = (date: string) =>
  new Date(date).toLocaleDateString("ru-KZ", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Almaty",
  });
/** Deadlines need the hour: collecting can stop in the morning of that day. */
export const deadlineText = (date: string) =>
  new Date(date).toLocaleString("ru-KZ", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Almaty",
  });
