"use client";
import { useMemo, useSyncExternalStore } from "react";
import type { Product } from "@/lib/domain";

export type CartItem = {
  product: Product;
  size: string;
  color: string;
  quantity: number;
};
type SavedItem = {
  id: string;
  /** Kept to name the product once it is no longer on sale. */
  name?: string;
  size: string;
  color: string;
  quantity: number;
};
type Attempt = { digest: string; key: string };

// Memory keeps the cart working where the browser blocks storage.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
function read(key: string) {
  const known = memory.get(key);
  if (known !== undefined) return known;
  let saved = "";
  try {
    saved = localStorage.getItem(key) || "";
  } catch {}
  memory.set(key, saved);
  return saved;
}
function store(key: string, value: string) {
  memory.set(key, value);
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {}
}
function write(key: string, value: string) {
  store(key, value);
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  const changed = (event: StorageEvent) => {
    // Another tab changed the cart (key is null when storage was cleared).
    if (event.key) memory.set(event.key, event.newValue || "");
    else memory.clear();
    listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", changed);
  };
}

/** Restores only what can still be ordered; prices always come from `products`. */
export function restoreCart(raw: string, products: Product[]): CartItem[] {
  let saved: unknown;
  try {
    saved = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  return (saved as (SavedItem | null)[]).slice(0, 20).flatMap((item) => {
    const product = products.find((p) => p.id === item?.id);
    return item &&
      product?.sizes.includes(item.size) &&
      product.colors.includes(item.color) &&
      Number.isInteger(item.quantity) &&
      item.quantity >= 1 &&
      item.quantity <= 20
      ? [{ product, size: item.size, color: item.color, quantity: item.quantity }]
      : [];
  });
}

/** Names of saved products that can no longer be ordered as they were chosen. */
export function unavailable(raw: string, products: Product[]): string[] {
  let saved: unknown;
  try {
    saved = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  const lost = (saved as (SavedItem | null)[])
    .slice(0, 20)
    .filter(
      (item) => item && !restoreCart(JSON.stringify([item]), products).length,
    )
    .map((item) => {
      const name =
        products.find((p) => p.id === item!.id)?.name || item!.name;
      return typeof name === "string"
        ? `${name} (${item!.size}, ${item!.color})`
        : "Товар";
    });
  return [...new Set(lost)];
}

export function useCart(campaignId: string, products: Product[]) {
  const key = `zakupai-cart:${campaignId}`;
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => "",
  );
  const cart = useMemo(() => restoreCart(raw, products), [raw, products]);
  const lost = useMemo(() => unavailable(raw, products), [raw, products]);
  const setCart = (items: CartItem[]) =>
    write(
      key,
      items.length
        ? JSON.stringify(
            items.map(({ product, size, color, quantity }) => ({
              id: product.id,
              name: product.name,
              size,
              color,
              quantity,
            })),
          )
        : "",
    );
  return [cart, setCart, lost] as const;
}

/**
 * The same order sent again gets the same key, even after a page reload, so a
 * lost answer cannot create a second order. Only a digest is stored: the name
 * and phone number never are.
 */
export async function orderKey(campaignId: string, payload: string) {
  const slot = `zakupai-attempt:${campaignId}`;
  const digest = [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload)),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  try {
    const saved = JSON.parse(read(slot)) as Attempt;
    if (saved.digest === digest) return saved.key;
  } catch {}
  const key = crypto.randomUUID();
  write(slot, JSON.stringify({ digest, key } satisfies Attempt));
  return key;
}
/** Does not redraw: the page is about to be replaced by the placed order. */
export function clearOrder(campaignId: string) {
  for (const key of [`zakupai-cart:${campaignId}`, `zakupai-attempt:${campaignId}`])
    store(key, "");
}
