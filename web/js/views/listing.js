// A single listing: details, favorite, reviews (FR-3, FR-5, FR-6).
import { html, icon, starsFill, formatPrice, formatEventRange, formatLong, initials, toast, friendlyError, setBusy, $, $$ } from "../ui.js";
import {
  getListing, getBusiness, categoryMap, getReviews, userName, saveReview, deleteReview, setListingStatus, session,
} from "../data.js";
import { cover, typeLabel, heartButton, wireCommon, statusChip, emptyState } from "../components.js";
import { navigate } from "../router.js";
import { toDate } from "../ui.js";

const looksLikeEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || "");

function starsInput(current) {
  return html`
    <fieldset class="stars-input">
      <legend class="sr">Your rating</legend>
      ${[5, 4, 3, 2, 1].map((n) => html`
        <input type="radio" name="rating" id="rate${n}" value="${n}" ${current === n ? "checked" : ""}>
        <label for="rate${n}" title="${n} star${n > 1 ? "s" : ""}"><span class="sr">${n} star${n > 1 ? "s" : ""}</span>
          <svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></label>`)}
    </fieldset>`;
}

function reviewItem(r, name, mine, isAdmin) {
  return html`
    <li class="review">
      <span class="avatar avatar--sm" aria-hidden="true">${initials(name)}</span>
      <div class="review__main">
        <p class="review__head"><strong>${mine ? "You" : name}</strong>
          <span class="stars" role="img" aria-label="${r.rating} out of 5">${starsFill(r.rating)}</span>
          <span class="muted small">${formatLong(r.created_at)}${r.updated_at ? " · edited" : ""}</span></p>
        ${r.comment ? html`<p class="review__text">${r.comment}</p>` : ""}
        ${(mine || isAdmin) ? html`<button type="button" class="linkbtn" data-del-review="${r.user_id}">${mine ? "Delete my review" : "Delete review (admin)"}</button>` : ""}
      </div>
    </li>`;
}

export async function listingView({ params }) {
  const me = session.user.uid;
  const isAdmin = session.profile?.role === "admin";
  let listing;
  try { listing = await getListing(params.id); }
  catch (err) { if (err.code === "permission-denied") listing = null; else throw err; }
  if (!listing) {
    return { title: "Not found", html: emptyState({
      title: "This listing isn't available",
      text: "It may have been removed or hidden by its owner.",
      action: html`<a class="btn btn--primary" href="#/discover">Back to Discover</a>`,
    }) };
  }
  const [business, categories, reviews] = await Promise.all([
    getBusiness(listing.business_id).catch(() => null), categoryMap(), getReviews(listing.id).catch(() => []),
  ]);
  const names = await Promise.all(reviews.map((r) => userName(r.user_id)));
  const isOwner = listing.owner_id === me;
  const myReview = reviews.find((r) => r.user_id === me) || null;
  const avg = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;
  const cat = categories[listing.category_id];
  const isEvent = listing.type === "event";
  const ended = isEvent && (toDate(listing.event_end) || toDate(listing.event_start)) < new Date();

  return {
    title: listing.title,
    html: html`
      <a class="backlink" href="#/discover">${icon("back", 18)} Back</a>
      ${listing.status !== "active" ? html`<div class="banner banner--warn">${statusChip(listing.status)}
        ${listing.status === "removed" ? "An admin removed this listing for breaking the rules. Only you and admins can see it." : "This listing is hidden. Only you and admins can see it."}</div>` : ""}

      <article class="detail">
        <div class="detail__media">${cover(listing, "cover--lg")}</div>
        <div class="detail__main">
          <div class="detail__tags">
            <span class="chip">${typeLabel(listing.type)}</span>
            ${cat ? html`<a class="chip chip--link" href="#/discover?cat=${cat.id}">${cat.name}</a>` : ""}
            ${ended ? html`<span class="chip chip--muted">Ended</span>` : ""}
          </div>
          <h1>${listing.title}</h1>
          <p class="detail__rating">
            ${reviews.length ? html`<span class="stars" role="img" aria-label="${avg.toFixed(1)} out of 5">${starsFill(avg)}</span>
              <strong>${avg.toFixed(1)}</strong> <a href="#reviews" data-jump>(${reviews.length} review${reviews.length === 1 ? "" : "s"})</a>`
              : html`<span class="muted">No reviews yet</span>`}
          </p>
          <p class="detail__price">${formatPrice(listing.price)}</p>

          <ul class="facts">
            ${isEvent ? html`<li>${icon("calendar", 18)}<span>${formatEventRange(listing.event_start, listing.event_end)}</span></li>` : ""}
            ${listing.location ? html`<li>${icon("pin", 18)}<span>${listing.location}</span></li>` : ""}
            ${listing.availability ? html`<li>${icon("clock", 18)}<span>${listing.availability}</span></li>` : ""}
            ${business ? html`<li>${icon("store", 18)}<span>By <a href="#/business/${business.id}">${business.name}</a></span></li>` : ""}
          </ul>

          <div class="actions">
            ${heartButton(listing.id, "heart--btn")}
            ${isOwner ? html`<a class="btn" href="#/shop/listing/${listing.id}/edit">${icon("edit", 18)} Edit listing</a>` : ""}
            ${isAdmin && !isOwner ? html`<button type="button" class="btn ${listing.status === "removed" ? "" : "btn--danger"}" data-admin-toggle>
              ${listing.status === "removed" ? "Restore listing" : "Remove listing"}</button>` : ""}
          </div>
        </div>
      </article>

      ${listing.description ? html`<section class="section"><h2>About</h2><p class="prose">${listing.description}</p></section>` : ""}

      ${business ? html`
        <section class="section">
          <h2>Sold by</h2>
          <a class="bizrow" href="#/business/${business.id}">
            <span class="avatar" aria-hidden="true">${initials(business.name)}</span>
            <span><strong>${business.name}</strong><br><span class="muted small">${business.type === "organization" ? "Student organization" : "Student business"}${business.location ? ` · ${business.location}` : ""}</span></span>
          </a>
          ${business.contact_info ? html`<p class="small">Contact: ${looksLikeEmail(business.contact_info)
            ? html`<a href="mailto:${business.contact_info}">${business.contact_info}</a>` : business.contact_info}</p>` : ""}
        </section>` : ""}

      <section class="section" id="reviews">
        <h2>Reviews</h2>
        ${!isOwner ? html`
          <form class="form reviewform" data-review-form novalidate>
            <h3>${myReview ? "Edit your review" : "Leave a review"}</h3>
            ${starsInput(myReview?.rating)}
            <div class="field"><label for="comment">Comment (optional)</label>
              <textarea id="comment" name="comment" rows="3" maxlength="2000" placeholder="What was it like?">${myReview?.comment || ""}</textarea></div>
            <p class="form__error" data-error role="alert" hidden></p>
            <button class="btn btn--primary" type="submit">${myReview ? "Save changes" : "Post review"}</button>
          </form>` : html`<p class="muted">You can't review your own listing.</p>`}
        ${reviews.length
          ? html`<ul class="reviews">${reviews.map((r, i) => reviewItem(r, names[i], r.user_id === me, isAdmin))}</ul>`
          : html`<p class="muted">Be the first to review this.</p>`}
      </section>`,
    mount(root) {
      wireCommon(root);
      const refresh = () => navigate(`/listing/${listing.id}`);

      const form = $("[data-review-form]", root);
      if (form) form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const err = $("[data-error]", form);
        const rating = Number(new FormData(form).get("rating"));
        if (!rating) { err.textContent = "Pick a star rating first."; err.hidden = false; return; }
        err.hidden = true;
        const btn = $("button[type=submit]", form);
        setBusy(btn, true, "Saving…");
        try {
          await saveReview(listing, rating, form.comment.value.trim(), myReview);
          toast(myReview ? "Review updated" : "Thanks for your review!");
          refresh();
        } catch (ex) {
          err.textContent = friendlyError(ex); err.hidden = false;
          setBusy(btn, false);
        }
      });

      $$("[data-del-review]", root).forEach((b) => b.addEventListener("click", async () => {
        if (!confirm("Delete this review?")) return;
        try { await deleteReview(listing.id, b.dataset.delReview); toast("Review deleted"); refresh(); }
        catch (ex) { toast(friendlyError(ex), "error"); }
      }));

      const toggle = $("[data-admin-toggle]", root);
      if (toggle) toggle.addEventListener("click", async () => {
        const next = listing.status === "removed" ? "active" : "removed";
        if (next === "removed" && !confirm("Remove this listing for breaking the rules?")) return;
        try { await setListingStatus(listing.id, next); toast(next === "removed" ? "Listing removed" : "Listing restored"); refresh(); }
        catch (ex) { toast(friendlyError(ex), "error"); }
      });

      const jump = $("[data-jump]", root);
      if (jump) jump.addEventListener("click", (e) => { e.preventDefault(); $("#reviews", root).scrollIntoView({ behavior: "smooth" }); });
    },
  };
}
