// Reusable pieces of UI: listing cards, empty states, the placeholder art, favorite buttons.
import { html, raw, icon, formatPrice, formatEventRange, toDate, initials } from "./ui.js";
import { session, toggleFavorite } from "./data.js";
import { toast, friendlyError, $$ } from "./ui.js";

const TINTS = ["t-green", "t-yellow", "t-pink", "t-navy"];

// A friendly picture for listings without a photo: the four-square bento mark.
export function art(seed = "", cls = "") {
  let n = 0;
  for (const ch of String(seed)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  const tint = TINTS[n % TINTS.length];
  const order = [["#2f5d50", "#f2c94c", "#e8a0a6", "#1b2a4a"], ["#f2c94c", "#2f5d50", "#1b2a4a", "#e8a0a6"],
    ["#e8a0a6", "#1b2a4a", "#2f5d50", "#f2c94c"], ["#1b2a4a", "#e8a0a6", "#f2c94c", "#2f5d50"]][(n >>> 3) % 4];
  const sq = (x, y, c) => `<rect x="${x}" y="${y}" width="22" height="22" rx="5" fill="${c}"/>`;
  return raw(`<div class="art ${tint} ${cls}" aria-hidden="true"><svg viewBox="0 0 48 48" width="44%" height="44%">${sq(0, 0, order[0])}${sq(26, 0, order[1])}${sq(0, 26, order[2])}${sq(26, 26, order[3])}</svg></div>`);
}

export function cover(listing, cls = "") {
  const photo = listing.photos && listing.photos[0];
  if (photo && /^(https:\/\/|data:image\/jpeg;base64,)/.test(photo)) {
    return html`<div class="cover ${cls}"><img src="${photo}" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback>${art(listing.id, "art--under")}</div>`;
  }
  return html`<div class="cover ${cls}">${art(listing.id)}</div>`;
}

// The inside of a round avatar: the profile photo if there is one, otherwise the initials.
export function avatarInner(profile) {
  if (profile?.profile_photo_url) return html`<img src="${profile.profile_photo_url}" alt="">`;
  return html`<span data-me-initials>${initials(profile?.name || "")}</span>`;
}

export function typeLabel(type) {
  return { product: "Product", service: "Service", event: "Event" }[type] || type;
}

export function heartButton(listingId, extraClass = "") {
  const on = session.favorites.has(listingId);
  return html`<button type="button" class="heart ${extraClass} ${on ? "heart--on" : ""}" data-fav="${listingId}"
    aria-pressed="${on ? "true" : "false"}" aria-label="${on ? "Remove from saved" : "Save"}">${icon("heart", 20)}</button>`;
}

export function listingCard(l, { businesses = {}, categories = {} } = {}) {
  const biz = businesses[l.business_id];
  const cat = categories[l.category_id];
  const isEvent = l.type === "event";
  return html`
    <article class="card" data-card>
      <a class="card__link" href="#/listing/${l.id}" aria-label="${l.title}"></a>
      <div class="card__media">
        ${cover(l)}
        <span class="chip chip--float">${typeLabel(l.type)}</span>
        ${heartButton(l.id, "heart--float")}
      </div>
      <div class="card__body">
        <h3 class="card__title">${l.title}</h3>
        <p class="card__meta">${biz ? biz.name : "Student seller"}${cat ? ` · ${cat.name}` : ""}</p>
        <p class="card__foot">
          <strong class="price">${formatPrice(l.price)}</strong>
          ${isEvent && l.event_start ? html`<span class="muted small">${formatEventRange(l.event_start)}</span>` : ""}
          ${!isEvent && l.availability ? html`<span class="muted small">${l.availability}</span>` : ""}
        </p>
      </div>
    </article>`;
}

export function grid(cards, empty) {
  if (!cards.length) return empty;
  return html`<div class="grid">${cards}</div>`;
}

export function emptyState({ title, text, action }) {
  return html`
    <div class="empty">
      ${art("empty")}
      <h2>${title}</h2>
      ${text ? html`<p class="muted">${text}</p>` : ""}
      ${action || ""}
    </div>`;
}

export function skeletonGrid(n = 6) {
  return html`<div class="grid" aria-hidden="true">${Array.from({ length: n }, () =>
    html`<div class="card card--skeleton"><div class="card__media skeleton"></div><div class="card__body"><div class="skeleton skeleton--line"></div><div class="skeleton skeleton--line short"></div></div></div>`)}</div>`;
}

export function pageHead(title, sub, actions) {
  return html`
    <header class="pagehead">
      <div><h1>${title}</h1>${sub ? html`<p class="muted">${sub}</p>` : ""}</div>
      ${actions ? html`<div class="pagehead__actions">${actions}</div>` : ""}
    </header>`;
}

export function statusChip(status) {
  const label = { active: "Live", hidden: "Hidden", removed: "Removed by admin", suspended: "Suspended", pending: "Pending", fulfilled: "Fulfilled", cancelled: "Cancelled" }[status] || status;
  return html`<span class="chip chip--${status}">${label}</span>`;
}

// Makes every heart button and broken photo inside `root` work.
export function wireCommon(root) {
  $$("[data-fav]", root).forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = btn.dataset.fav;
      btn.disabled = true;
      try {
        const on = await toggleFavorite(id);
        $$(`[data-fav="${id}"]`, root).forEach((b) => {
          b.classList.toggle("heart--on", on);
          b.setAttribute("aria-pressed", on ? "true" : "false");
          b.setAttribute("aria-label", on ? "Remove from saved" : "Save");
        });
        root.dispatchEvent(new CustomEvent("favorite-changed", { detail: { id, on }, bubbles: true }));
        toast(on ? "Saved to your favorites" : "Removed from favorites");
      } catch (err) {
        toast(friendlyError(err), "error");
      } finally {
        btn.disabled = false;
      }
    });
  });
  $$("img[data-fallback]", root).forEach((img) => {
    img.addEventListener("error", () => img.remove(), { once: true });
  });
}

export function isUpcoming(l) {
  const end = toDate(l.event_end) || toDate(l.event_start);
  return !end || end >= new Date();
}
