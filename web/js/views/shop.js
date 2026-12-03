// "My shop": the dashboard for owners and clubs (FR-2, FR-3, FR-7).
import { html, icon, initials, formatPrice, formatEventRange, toast, friendlyError, $, $$ } from "../ui.js";
import {
  getMyBusinesses, getMyListings, categoryMap, setListingStatus, deleteListing, deleteBusiness, session,
} from "../data.js";
import { pageHead, emptyState, statusChip } from "../components.js";
import { typeLabel } from "../components.js";
import { navigate } from "../router.js";

function listingRow(l) {
  return html`
    <li class="row" data-row="${l.id}">
      <div class="row__main">
        <a class="row__title" href="#/listing/${l.id}">${l.title}</a>
        <p class="muted small">${typeLabel(l.type)} · ${formatPrice(l.price)}${l.type === "event" && l.event_start ? ` · ${formatEventRange(l.event_start)}` : ""}</p>
      </div>
      ${statusChip(l.status)}
      <div class="row__actions">
        ${l.status !== "removed" ? html`
          <a class="iconbtn" href="#/shop/listing/${l.id}/edit" aria-label="Edit ${l.title}">${icon("edit", 18)}</a>
          <button type="button" class="iconbtn" data-toggle="${l.id}" data-status="${l.status}"
            aria-label="${l.status === "active" ? "Hide" : "Show"} ${l.title}">${icon(l.status === "active" ? "eyeoff" : "eye", 18)}</button>` : ""}
        <button type="button" class="iconbtn iconbtn--danger" data-delete-listing="${l.id}" aria-label="Delete ${l.title}">${icon("trash", 18)}</button>
      </div>
    </li>`;
}

export async function shopView() {
  const uid = session.user.uid;
  const [businesses, listings, categories] = await Promise.all([getMyBusinesses(uid), getMyListings(uid), categoryMap()]);
  const byBiz = new Map();
  listings.forEach((l) => { (byBiz.get(l.business_id) || byBiz.set(l.business_id, []).get(l.business_id)).push(l); });

  return {
    title: "My shop",
    html: html`
      ${pageHead("My shop", "Run a student business or a club. Everything you post shows up in Discover.",
        businesses.length ? html`<a class="btn" href="#/shop/business/new">${icon("plus", 18)} New business or club</a>` : "")}
      ${!businesses.length ? emptyState({
        title: "Start selling or promote your club",
        text: "Create a profile in a minute. Then add products, services or events.",
        action: html`<a class="btn btn--primary" href="#/shop/business/new">${icon("plus", 18)} Create a profile</a>`,
      }) : businesses.map((b) => html`
        <section class="panel" data-biz="${b.id}">
          <header class="panel__head">
            <span class="avatar" aria-hidden="true">${initials(b.name)}</span>
            <div class="panel__title">
              <h2><a href="#/business/${b.id}">${b.name}</a></h2>
              <p class="muted small">${b.type === "organization" ? "Student organization" : "Student business"} · ${categories[b.category_id]?.name || b.category_id}</p>
            </div>
            ${statusChip(b.status)}
          </header>
          <div class="panel__actions">
            <a class="btn btn--small" href="#/shop/business/${b.id}/edit">${icon("edit", 16)} Edit profile</a>
            ${b.status === "active" ? html`<a class="btn btn--small btn--primary" href="#/shop/listing/new?biz=${b.id}">${icon("plus", 16)} Add listing</a>` : ""}
            <button type="button" class="btn btn--small btn--outline-danger" data-delete-biz="${b.id}">${icon("trash", 16)} Delete</button>
          </div>
          ${b.status === "suspended" ? html`<p class="banner banner--warn">An admin suspended this profile, so you can't add listings.</p>` : ""}
          ${(byBiz.get(b.id) || []).length
            ? html`<ul class="rows">${byBiz.get(b.id).map(listingRow)}</ul>`
            : html`<p class="muted">No listings yet.</p>`}
        </section>`)}`,
    mount(root) {
      const again = () => navigate("/shop");
      $$("[data-toggle]", root).forEach((b) => b.addEventListener("click", async () => {
        const next = b.dataset.status === "active" ? "hidden" : "active";
        try { await setListingStatus(b.dataset.toggle, next); toast(next === "hidden" ? "Listing hidden" : "Listing is live"); again(); }
        catch (err) { toast(friendlyError(err), "error"); }
      }));
      $$("[data-delete-listing]", root).forEach((b) => b.addEventListener("click", async () => {
        if (!confirm("Delete this listing for good?")) return;
        try { await deleteListing(b.dataset.deleteListing); toast("Listing deleted"); again(); }
        catch (err) { toast(friendlyError(err), "error"); }
      }));
      $$("[data-delete-biz]", root).forEach((b) => b.addEventListener("click", async () => {
        const id = b.dataset.deleteBiz;
        if (!confirm("Delete this profile and all its listings? This can't be undone.")) return;
        try {
          for (const l of listings.filter((x) => x.business_id === id)) await deleteListing(l.id);
          await deleteBusiness(id);
          toast("Profile deleted");
          again();
        } catch (err) { toast(friendlyError(err), "error"); }
      }));
    },
  };
}
