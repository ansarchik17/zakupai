import { currentUser } from "@/lib/auth";
import { api, owner, repository } from "@/lib/server";
import {
  csv,
  ordersTable,
  procurement,
} from "@/lib/domain";
export const GET = api(async (request) => {
  // The button is a link, so without this the error text would open as a page.
  if (
    request.headers.get("sec-fetch-mode") === "navigate" &&
    !(await currentUser())
  )
    return new Response(null, { status: 303, headers: { Location: "/login" } });
  const data = await repository().dashboard(await owner());
  if (!data)
    return Response.json(
      { error: "Нет рабочего пространства" },
      { status: 404 },
    );
  const p = new URL(request.url).searchParams,
    campaign = p.get("campaign") || undefined;
  const rows: (string | number)[][] =
    p.get("type") === "procurement"
      ? [
          [
            "Товар",
            "Цвет",
            "Размер",
            "Заказано, шт.",
            "Полностью оплачено, шт.",
          ],
          ...procurement(data.orders, campaign).map((r) => [
            r.name,
            r.color,
            r.size,
            r.quantity,
            r.paidQuantity,
          ]),
        ]
      : ordersTable(
          data.orders.filter((o) => !campaign || o.campaign_id === campaign),
          data.campaigns,
        );
  return new Response(csv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="zakupai-export.csv"',
      "Cache-Control": "no-store",
    },
  });
});
