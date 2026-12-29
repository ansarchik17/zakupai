import type { ZodError } from "zod";

const labels: Record<string, string> = {
  customer: "Имя",
  phone: "Телефон",
  comment: "Комментарий",
  consent: "Согласие",
  quantity: "Количество",
  size: "Размер",
  color: "Цвет",
  name: "Название или имя",
  workspaceName: "Название группы",
  supplier: "Поставщик",
  closesAt: "Срок сбора",
  description: "Описание",
  price: "Цена",
  sizes: "Размеры",
  colors: "Цвета",
  image: "Ссылка на фотографию",
  pickup: "Место и условия выдачи",
  kaspiUrl: "Ссылка Kaspi",
  amount: "Сумма",
  email: "Email",
  password: "Пароль",
  currentPassword: "Текущий пароль",
  code: "Код из письма",
};
type Issue = ZodError["issues"][number];

function describe(issue: Issue) {
  // Our own schema messages are written in Russian and stand on their own.
  if (/[а-яё]/i.test(issue.message)) return issue.message;
  const field = issue.path.findLast((part) => typeof part === "string"),
    label = labels[String(field)];
  if (!label) return "Проверьте данные и попробуйте ещё раз";
  if (issue.code === "too_small") {
    if (issue.origin === "string")
      return Number(issue.minimum) > 1
        ? `«${label}»: минимум символов — ${issue.minimum}`
        : `«${label}»: заполните поле`;
    if (issue.origin === "array") return `«${label}»: укажите хотя бы одно значение`;
    return `«${label}»: не меньше ${issue.minimum}`;
  }
  if (issue.code === "too_big") {
    if (issue.origin === "string")
      return `«${label}»: максимум символов — ${issue.maximum}`;
    if (issue.origin === "array")
      return `«${label}»: максимум значений — ${issue.maximum}`;
    return `«${label}»: не больше ${issue.maximum}`;
  }
  return `Проверьте поле «${label}»`;
}

/** Validation errors in plain words: no field names from the code, no English. */
export function validationMessage(error: ZodError) {
  return [...new Set(error.issues.map(describe))].slice(0, 3).join(". ");
}
