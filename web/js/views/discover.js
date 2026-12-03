// Discover (browse, search, filter) and Events pages.
import { html, icon, $, $$ } from "../ui.js";
import { getActiveListings, categoryMap, getCategories, businessMap, recommendedFor, session } from "../data.js";
import { listingCard, grid, emptyState, pageHead, wireCommon, isUpcoming } from "../components.js";
import { navigate, buildQuery } from "../router.js";
import { toDate } from "../ui.js";

const PRICE_OPTIONS = [["", "Any price"], ["free", "Free"], ["25", "Up to $25"], ["50", "Up to $50"], ["100", "Up to $100"]];
const SORT_OPTIONS = [["new", "Newest"], ["low", "Price: low to high"], ["high", "Price: high to low"]];
const TYPE_OPTIONS = [["", "All types"], ["product", "Products"], ["service", "Services"], ["event", "Events"]];
const SELLER_OPTIONS = [["", "Businesses & clubs"], ["business", "Businesses"], ["organization", "Organizations"]];

const optionHtml = (opts, current) =>
  opts.map(([v, label]) => html`<option value="${v}" ${v === (current || "") ? "selected" : ""}>${label}</option>`);

export function applyFilters(all, f, { businesses, categories }) {
  const terms = (f.q || "").toLowerCase().split(/\s+/).filter(Boolean);
  let out = all.filter((l) => l.type !== "event" || isUpcoming(l) || f.type === "event");
  if (f.cat) out = out.filter((l) => l.category_id === f.cat);
  if (f.type) out = out.filter((l) => l.type === f.type);
  if (f.biz) out = out.filter((l) => l.business_type === f.biz);
  if (f.price === "free") out = out.filter((l) => l.price === 0);
  else if (f.price) out = out.filter((l) => l.price <= Number(f.price));
  if (terms.length) {
    out = out.filter((l) => {
      const hay = [l.title_lower, l.description, (l.keywords || []).join(" "), businesses[l.business_id]?.name,
        categories[l.category_id]?.name, l.location].join(" ").toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }
  const ms = (l) => toDate(l.created_at)?.getTime() || 0;
  if (f.sort === "low") out.sort((a, b) => a.price - b.price);
  else if (f.sort === "high") out.sort((a, b) => b.price - a.price);
  else out.sort((a, b) => ms(b) - ms(a));
  return out;
}

export async function discoverView({ query }) {
  const [all, cats, categories, businesses] = await Promise.all([
    getActiveListings(), getCategories(), categoryMap(), businessMap(),
  ]);
  const f = { q: query.q || "", cat: query.cat || "", type: query.type || "", biz: query.biz || "", price: query.price || "", sort: query.sort || "new" };
  const results = applyFilters(all, f, { businesses, categories });
  const hasFilters = !!(f.q || f.cat || f.type || f.biz || f.price);
  const recs = !hasFilters ? await recommendedFor(all) : [];
  const ctx = { businesses, categories };

  // Each category gets a round emoji badge, like the category row on Etsy.
  const EMOJI = { beauty: "💇", photography: "📷", food: "🌮", art: "🎨", tutoring: "📚", "tech-repair": "🛠️", fashion: "👗", "clubs-social": "🎉" };
  const TINT = ["t-green", "t-yellow", "t-pink", "t-navy"];
  const cat = (id, label, emoji, i) => html`
    <button type="button" class="cat ${f.cat === id ? "cat--on" : ""}" data-cat="${id}" aria-pressed="${f.cat === id ? "true" : "false"}">
      <span class="cat__dot ${TINT[i % 4]}" aria-hidden="true">${emoji}</span><span class="cat__label">${label}</span></button>`;

  const first = (session.profile?.name || "").trim().split(/\s+/)[0];
  const startMs = (l) => toDate(l.event_start)?.getTime() || 0;
  const soon = all.filter((l) => l.type === "event" && isUpcoming(l)).sort((a, b) => startMs(a) - startMs(b)).slice(0, 8);
  const created = (l) => toDate(l.created_at)?.getTime() || 0;
  const fresh = all.filter((l) => l.type !== "event").sort((a, b) => created(b) - created(a)).slice(0, 8);
  const catName = f.cat ? categories[f.cat]?.name : "";

  return {
    title: "Discover",
    html: html`
      ${hasFilters ? "" : html`
      <section class="welcome">
        <div class="welcome__text">
          <p class="eyebrow">${first ? `Hi ${first} 👋` : "Welcome 👋"}</p>
          <h1>Find something good from a fellow Panther</h1>
          <p class="welcome__sub">Student-run businesses, clubs and events at Georgia State.</p>
          <div class="welcome__actions">
            <a class="btn btn--dark" href="#/events">See what's on</a>
            <a class="btn btn--glass" href="#/shop">Start selling</a>
          </div>
        </div>
        <div class="welcome__art" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      </section>`}

      <nav class="cats" aria-label="Categories">
        ${cat("", "All", "✨", 0)}${cats.map((c, i) => cat(c.id, c.name, EMOJI[c.id] || "🛍️", i + 1))}
      </nav>
      <form class="filters" data-filters aria-label="Filters">
        <span class="filters__label">${icon("sliders", 16)} Filter</span>
        <select name="type" aria-label="Type">${optionHtml(TYPE_OPTIONS, f.type)}</select>
        <select name="biz" aria-label="Seller">${optionHtml(SELLER_OPTIONS, f.biz)}</select>
        <select name="price" aria-label="Price">${optionHtml(PRICE_OPTIONS, f.price)}</select>
        <select name="sort" aria-label="Sort">${optionHtml(SORT_OPTIONS, f.sort)}</select>
        ${hasFilters ? html`<a class="btn btn--quiet btn--small" href="#/discover">Clear</a>` : ""}
      </form>

      ${!hasFilters && soon.length ? html`
        <section class="section">
          <div class="sectionhead"><h2>Happening soon</h2><a href="#/events">See all events</a></div>
          <div class="rail">${soon.map((l) => listingCard(l, ctx))}</div>
        </section>` : ""}

      ${recs.length ? html`
        <section class="section">
          <div class="sectionhead"><h2>Picked for you</h2><span class="muted small">Based on what you've saved</span></div>
          <div class="rail">${recs.map((l) => listingCard(l, ctx))}</div>
        </section>` : ""}

      ${!hasFilters && fresh.length ? html`
        <section class="section">
          <div class="sectionhead"><h2>Fresh from student sellers</h2></div>
          <div class="rail">${fresh.map((l) => listingCard(l, ctx))}</div>
        </section>` : ""}

      <section class="section" aria-live="polite">
        <div class="sectionhead"><h2>${hasFilters
          ? `${results.length} result${results.length === 1 ? "" : "s"}${f.q ? ` for “${f.q}”` : catName ? ` in ${catName}` : ""}`
          : "Browse everything"}</h2></div>
        ${grid(results.map((l) => listingCard(l, ctx)), emptyState({
          title: "No listings match your search",
          text: hasFilters ? "Try a different word, or clear the filters." : "Nothing has been posted yet. Be the first!",
          action: hasFilters ? html`<a class="btn" href="#/discover">Clear filters</a>` : html`<a class="btn btn--primary" href="#/shop">Start selling</a>`,
        }))}
      </section>`,
    mount(root) {
      const read = () => {
        const next = { ...f };
        $$("[data-filters]", root).forEach((form) => {
          new FormData(form).forEach((v, k) => { next[k] = String(v); });
        });
        return next;
      };
      const go = (next) => {
        const q = { q: next.q.trim(), cat: next.cat, type: next.type, biz: next.biz, price: next.price, sort: next.sort === "new" ? "" : next.sort };
        navigate("/discover" + buildQuery(q), { replace: true });
      };
      $$("[data-filters]", root).forEach((form) => {
        form.addEventListener("submit", (e) => { e.preventDefault(); go(read()); });
        form.addEventListener("change", (e) => { if (e.target.tagName === "SELECT") go(read()); });
      });
      $$("[data-cat]", root).forEach((b) => b.addEventListener("click", () => go({ ...read(), cat: b.dataset.cat })));
      wireCommon(root);
    },
  };
}

export async function eventsView() {
  const [all, categories, businesses] = await Promise.all([getActiveListings(), categoryMap(), businessMap()]);
  const events = all.filter((l) => l.type === "event");
  const start = (l) => toDate(l.event_start)?.getTime() || 0;
  const upcoming = events.filter(isUpcoming).sort((a, b) => start(a) - start(b));
  const past = events.filter((l) => !isUpcoming(l)).sort((a, b) => start(b) - start(a));
  const ctx = { businesses, categories };
  const isOrg = session.profile?.role === "organization";

  return {
    title: "Events",
    html: html`
      ${pageHead("Campus events", "Photo walks, workshops, fundraisers and more.",
        isOrg ? html`<a class="btn btn--primary" href="#/shop/listing/new?type=event">${icon("plus", 18)} Post an event</a>` : "")}
      <section class="section">
        <h2>Coming up</h2>
        ${grid(upcoming.map((l) => listingCard(l, ctx)), emptyState({
          title: "No upcoming events",
          text: "Clubs can post events from My shop.",
        }))}
      </section>
      ${past.length ? html`
        <section class="section">
          <h2>Past events</h2>
          <div class="grid grid--dim">${past.map((l) => listingCard(l, ctx))}</div>
        </section>` : ""}`,
    mount(root) { wireCommon(root); },
  };
}
