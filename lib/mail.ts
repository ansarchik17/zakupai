import { env } from "cloudflare:workers";
import { AppError } from "./domain";
import { validCodeSecret } from "./auth-crypto";
import { directSmtpConfigured, smtp } from "./smtp";
import { mailProblem } from "./smtp-transport";
import type { MailMessage } from "./smtp-transport";

export function mailConfigured() {
  return (
    directSmtpConfigured() ||
    Boolean(env.SMTP_RELAY_URL && env.SMTP_RELAY_TOKEN)
  );
}

/**
 * A letter alone is not enough: accounts are confirmed with a code, and codes
 * need a signing key. Without it an invitation could be sent but never accepted.
 */
export type MailSetup = "ready" | "no_mail" | "no_code_key";
export function mailSetup(): MailSetup {
  if (!mailConfigured()) return "no_mail";
  return validCodeSecret(env.EMAIL_CODE_SECRET) ? "ready" : "no_code_key";
}
export const setupProblem = (setup: Exclude<MailSetup, "ready">) =>
  setup === "no_mail"
    ? "Сначала подключите почту: приглашение и код подтверждения приходят на email организатора."
    : "Письма отправляются, но коды подтверждения не работают: проверьте EMAIL_CODE_SECRET в настройках сервера.";

async function deliverMail(message: MailMessage) {
  if (!mailConfigured())
    throw new AppError(
      "Почта пока не подключена. Подтверждение email недоступно.",
      503,
    );
  try {
    if (directSmtpConfigured()) {
      await smtp(message);
      return;
    }
    const relay = new URL(env.SMTP_RELAY_URL!);
    if (
      relay.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(relay.hostname)
    )
      throw new Error("Mail relay requires HTTPS");
    const response = await fetch(relay, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.SMTP_RELAY_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error("SMTP relay rejected delivery");
  } catch (error) {
    console.error(
      "SMTP delivery failed",
      error instanceof Error ? error.message : "Unknown error",
    );
    throw new AppError(mailProblem(error), 503);
  }
}
export function accessLinkUrl(request: Request, token: string) {
  const base = new URL(env.ZAKUPAI_PUBLIC_URL || request.url);
  if (!["http:", "https:"].includes(base.protocol))
    throw new Error("Invalid public URL");
  return new URL(`/invite/${token}`, base.origin).href;
}
export async function sendAccessLink(
  email: string,
  name: string,
  url: string,
  reset = false,
) {
  await deliverMail({
    to: email,
    subject: reset ? "Смена пароля ZakupAI" : "Приглашение в ZakupAI",
    text: `${name}, здравствуйте!\n\n${reset ? "Администратор подготовил для вас ссылку для смены пароля." : "Вас пригласили стать организатором в ZakupAI."}\n\nОткройте ссылку, запросите код на этот email и задайте пароль:\n${url}\n\nСсылка действует 24 часа. Без кода из отдельного письма войти в аккаунт нельзя.\n\nЕсли вы не ожидали это письмо, проигнорируйте его.`,
  });
}

export async function sendEmailCode(email: string, name: string, code: string) {
  await deliverMail({
    to: email,
    subject: "Код подтверждения ZakupAI",
    text: `${name}, ваш код для подтверждения email в ZakupAI:\n\n${code}\n\nКод действует 10 минут и подходит только для этого приглашения или восстановления пароля. Не сообщайте код другим людям, в том числе администратору.\n\nЕсли вы не запрашивали код, проигнорируйте это письмо.`,
  });
}

export async function sendSmtpTest() {
  const to = env.SMTP_FROM_EMAIL?.trim();
  if (!to) throw new AppError("Не настроен адрес отправителя", 503);
  await deliverMail({
    to,
    subject: "ZakupAI: проверка SMTP",
    text: "Это тестовое письмо ZakupAI.\n\nSMTP-соединение, защищённая авторизация и отправка писем работают. Теперь приглашения и коды подтверждения отправляются с этого адреса.\n\nНикаких действий с аккаунтами организаторов это письмо не выполняет.",
  });
  return { sent: true, to };
}
