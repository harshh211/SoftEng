// My orders (buyer side). Sellers manage orders from My shop.
import { html, formatPrice, formatLong, toast, friendlyError, $$ } from "../ui.js";
import { session, getMyOrders, setOrderStatus, getBusiness } from "../data.js";
import { pageHead, emptyState, statusChip } from "../components.js";
import { navigate } from "../router.js";

export function orderItems(order) {
  return html`<ul class="orderitems">${order.items.map((it) => html`
    <li><span>${it.quantity} × <a href="#/listing/${it.listing_id}">${it.title}</a></span>
      <span>${formatPrice(it.price * it.quantity)}</span></li>`)}</ul>`;
}

export async function ordersView() {
  const orders = await getMyOrders(session.user.uid);
  const names = new Map(await Promise.all([...new Set(orders.map((o) => o.business_id))]
    .map(async (id) => [id, (await getBusiness(id).catch(() => null))?.name || "A business"])));

  return {
    title: "My orders",
    html: html`
      ${pageHead("My orders", "Orders you sent to sellers. Pay the seller in person when you pick up.")}
      ${orders.length ? html`<div class="orders">${orders.map((o) => html`
        <section class="panel" data-order-id="${o.id}">
          <header class="panel__head">
            <div class="panel__title">
              <h2><a href="#/business/${o.business_id}">${names.get(o.business_id)}</a></h2>
              <p class="muted small">${formatLong(o.created_at)}</p>
            </div>
            ${statusChip(o.status)}
          </header>
          ${orderItems(o)}
          <footer class="panel__actions cartfoot">
            <span>Total <strong>${formatPrice(o.total)}</strong></span>
            ${o.status === "pending" ? html`<button type="button" class="btn btn--small btn--outline-danger" data-cancel="${o.id}">Cancel order</button>` : ""}
          </footer>
        </section>`)}</div>`
        : emptyState({
          title: "No orders yet",
          text: "Add something to your cart and place an order.",
          action: html`<a class="btn btn--primary" href="#/discover">Browse Discover</a>`,
        })}`,
    mount(root) {
      $$("[data-cancel]", root).forEach((b) => b.addEventListener("click", async () => {
        if (!confirm("Cancel this order?")) return;
        b.disabled = true;
        try { await setOrderStatus(b.dataset.cancel, "cancelled"); toast("Order cancelled"); navigate("/orders"); }
        catch (err) { toast(friendlyError(err), "error"); b.disabled = false; }
      }));
    },
  };
}
