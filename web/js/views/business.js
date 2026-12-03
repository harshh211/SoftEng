// A business or club profile page (FR-2).
import { html, icon, initials, toast, friendlyError, $ } from "../ui.js";
import { getBusiness, getBusinessListings, categoryMap, setBusinessStatus, session } from "../data.js";
import { listingCard, grid, emptyState, wireCommon, statusChip } from "../components.js";
import { navigate } from "../router.js";

const looksLikeEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || "");

export async function businessView({ params }) {
  const me = session.user.uid;
  const isAdmin = session.profile?.role === "admin";
  let biz;
  try { biz = await getBusiness(params.id); }
  catch (err) { if (err.code === "permission-denied") biz = null; else throw err; }
  if (!biz) {
    return { title: "Not found", html: emptyState({
      title: "This profile isn't available",
      text: "It may have been suspended or deleted.",
      action: html`<a class="btn btn--primary" href="#/discover">Back to Discover</a>`,
    }) };
  }
  const [listings, categories] = await Promise.all([getBusinessListings(biz.id).catch(() => []), categoryMap()]);
  const isOwner = biz.owner_id === me;
  const cat = categories[biz.category_id];
  const isOrg = biz.type === "organization";
  const ctx = { businesses: { [biz.id]: biz }, categories };

  return {
    title: biz.name,
    html: html`
      <a class="backlink" href="#/discover">${icon("back", 18)} Back</a>
      ${biz.status === "suspended" ? html`<div class="banner banner--warn">${statusChip("suspended")} This profile is suspended. Only the owner and admins can see it.</div>` : ""}
      <header class="bizhead">
        <span class="avatar avatar--xl" aria-hidden="true">${initials(biz.name)}</span>
        <div class="bizhead__main">
          <div class="detail__tags">
            <span class="chip">${isOrg ? "Student organization" : "Student business"}</span>
            ${cat ? html`<a class="chip chip--link" href="#/discover?cat=${cat.id}">${cat.name}</a>` : ""}
          </div>
          <h1>${biz.name}</h1>
          <ul class="facts">
            ${biz.location ? html`<li>${icon("pin", 18)}<span>${biz.location}</span></li>` : ""}
            ${biz.contact_info ? html`<li>${icon("mail", 18)}<span>${looksLikeEmail(biz.contact_info)
              ? html`<a href="mailto:${biz.contact_info}">${biz.contact_info}</a>` : biz.contact_info}</span></li>` : ""}
          </ul>
          <div class="actions">
            ${isOwner ? html`<a class="btn" href="#/shop/business/${biz.id}/edit">${icon("edit", 18)} Edit profile</a>
              <a class="btn btn--primary" href="#/shop/listing/new?biz=${biz.id}">${icon("plus", 18)} Add listing</a>` : ""}
            ${isAdmin && !isOwner ? html`<button type="button" class="btn ${biz.status === "suspended" ? "" : "btn--danger"}" data-suspend>
              ${biz.status === "suspended" ? "Reactivate profile" : "Suspend profile"}</button>` : ""}
          </div>
        </div>
      </header>
      ${biz.description ? html`<section class="section"><h2>About</h2><p class="prose">${biz.description}</p></section>` : ""}
      <section class="section">
        <h2>${isOrg ? "Events & offerings" : "Listings"}</h2>
        ${grid(listings.map((l) => listingCard(l, ctx)), emptyState({
          title: "Nothing posted yet",
          text: isOwner ? "Add your first listing so students can find you." : "Check back soon.",
        }))}
      </section>`,
    mount(root) {
      wireCommon(root);
      const btn = $("[data-suspend]", root);
      if (btn) btn.addEventListener("click", async () => {
        const next = biz.status === "suspended" ? "active" : "suspended";
        if (next === "suspended" && !confirm("Suspend this profile?")) return;
        try { await setBusinessStatus(biz.id, next); toast(next === "suspended" ? "Profile suspended" : "Profile reactivated"); navigate(`/business/${biz.id}`); }
        catch (err) { toast(friendlyError(err), "error"); }
      });
    },
  };
}
