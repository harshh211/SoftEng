// Cart and checkout (FR-12.1). Checkout is simulated: the seller gets an order request and the
// buyer pays them in person.
import { html, icon, initials, formatPrice, toast, friendlyError, $, $$ } from "../ui.js";
import {
  getCartItems, getListing, getBusiness, setCartQuantity, removeFromCart, placeOrders, ORDER_MAX_ITEMS,
} from "../data.js";
import { pageHead, emptyState } from "../components.js";
import { navigate } from "../router.js";

const sellable = (l) => l && l.status === "active" && ["product", "service"].includes(l.type);

export async function cartView() {
  const items = await getCartItems();
  const lines = await Promise.all(items.map(async (item) => {
    const listing = await getListing(item.listing_id).catch(() => null); // hidden or removed: denied
    return { item, listing: sellable(listing) ? listing : null, quantity: item.quantity };
  }));

  const groups = new Map();
  lines.forEach((l) => {
    const key = l.item.business_id;
    groups.set(key, [...(groups.get(key) || []), l]);
  });
  const entries = await Promise.all([...groups].map(async ([id, list]) => ({
    id, list, business: await getBusiness(id).catch(() => null),
  })));

  const subtotal = (list) => list.filter((l) => l.listing).reduce((n, l) => n + l.listing.price * l.quantity, 0);

  return {
    title: "Cart",
    html: html`
      ${pageHead("Your cart", "Review your items, then send the order to the seller.")}
      ${!entries.length ? emptyState({
        title: "Your cart is empty",
        text: "Add products or services from a listing.",
        action: html`<a class="btn btn--primary" href="#/discover">Browse Discover</a>`,
      }) : html`
        <p class="banner">Payments aren't online yet. When you place an order, the seller gets your request and you pay them in person.</p>
        ${entries.map(({ id, list, business }) => {
          const ready = list.filter((l) => l.listing);
          const sellerOk = business && business.status === "active";
          return html`
          <section class="panel" data-group="${id}">
            <header class="panel__head">
              <span class="avatar" aria-hidden="true">${initials(business?.name || "?")}</span>
              <div class="panel__title"><h2>${business ? html`<a href="#/business/${id}">${business.name}</a>` : "Seller unavailable"}</h2></div>
            </header>
            <ul class="rows">${list.map(({ item, listing, quantity }) => listing ? html`
              <li class="row" data-line="${item.id}">
                <div class="row__main">
                  <a class="row__title" href="#/listing/${item.id}">${listing.title}</a>
                  <p class="muted small">${formatPrice(listing.price)} each</p>
                </div>
                <div class="stepper" role="group" aria-label="Quantity for ${listing.title}">
                  <button type="button" class="iconbtn" data-dec="${item.id}" aria-label="One less" ${quantity <= 1 ? "disabled" : ""}>−</button>
                  <span class="stepper__n" aria-live="polite">${quantity}</span>
                  <button type="button" class="iconbtn" data-inc="${item.id}" aria-label="One more" ${quantity >= 10 ? "disabled" : ""}>+</button>
                </div>
                <strong class="row__price">${formatPrice(listing.price * quantity)}</strong>
                <button type="button" class="iconbtn iconbtn--danger" data-remove="${item.id}" aria-label="Remove ${listing.title}">${icon("trash", 18)}</button>
              </li>` : html`
              <li class="row" data-line="${item.id}">
                <div class="row__main"><span class="row__title">No longer available</span>
                  <p class="muted small">The seller removed or hid this listing.</p></div>
                <button type="button" class="iconbtn iconbtn--danger" data-remove="${item.id}" aria-label="Remove unavailable item">${icon("trash", 18)}</button>
              </li>`)}</ul>
            <footer class="panel__actions cartfoot">
              <span>Total <strong>${formatPrice(subtotal(list))}</strong></span>
              <button type="button" class="btn btn--primary" data-order="${id}" ${ready.length && sellerOk ? "" : "disabled"}>Place order</button>
            </footer>
            ${ready.length > ORDER_MAX_ITEMS ? html`<p class="muted small">Big carts are sent as several orders of up to ${ORDER_MAX_ITEMS} items.</p>` : ""}
          </section>`;
        })}`}`,
    mount(root) {
      const again = () => navigate("/cart");
      const run = async (btn, fn) => {
        btn.disabled = true;
        try { await fn(); again(); } catch (err) { toast(friendlyError(err), "error"); btn.disabled = false; }
      };
      const qty = (id) => lines.find((l) => l.item.id === id).quantity;
      $$("[data-inc]", root).forEach((b) => b.addEventListener("click", () => run(b, () => setCartQuantity(b.dataset.inc, qty(b.dataset.inc) + 1))));
      $$("[data-dec]", root).forEach((b) => b.addEventListener("click", () => run(b, () => setCartQuantity(b.dataset.dec, qty(b.dataset.dec) - 1))));
      $$("[data-remove]", root).forEach((b) => b.addEventListener("click", () => run(b, () => removeFromCart(b.dataset.remove))));
      $$("[data-order]", root).forEach((b) => b.addEventListener("click", async () => {
        const group = entries.find((e) => e.id === b.dataset.order);
        const ready = group.list.filter((l) => l.listing).map((l) => ({ listing: l.listing, quantity: l.quantity }));
        b.disabled = true;
        try {
          const n = await placeOrders(ready);
          toast(n > 1 ? `${n} orders sent` : "Order sent to the seller");
          navigate("/orders");
        } catch (err) { toast(friendlyError(err), "error"); b.disabled = false; }
      }));
    },
  };
}
