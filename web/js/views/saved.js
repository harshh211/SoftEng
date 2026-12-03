// Saved listings (FR-6) and the profile page.
import { html, icon, initials, toast, friendlyError, setBusy, $ } from "../ui.js";
import { loadFavorites, getListing, categoryMap, businessMap, session, updateMyName } from "../data.js";
import { listingCard, grid, emptyState, pageHead, wireCommon } from "../components.js";
import { logOut } from "../auth.js";
import { updateProfile, auth } from "../fb.js";

export async function savedView() {
  const favs = await loadFavorites(session.user.uid);
  const [categories, businesses] = await Promise.all([categoryMap(), businessMap()]);
  const found = await Promise.all(favs.map((f) => getListing(f.listing_id).catch(() => null)));
  // Listings that were hidden or removed since you saved them just don't show.
  const listings = found.filter((l) => l && l.status === "active");
  const ctx = { businesses, categories };

  return {
    title: "Saved",
    html: html`
      ${pageHead("Saved", "Listings you've saved. Only you can see this page.")}
      <section aria-live="polite" data-saved>
        ${grid(listings.map((l) => listingCard(l, ctx)), emptyState({
          title: "Nothing saved yet",
          text: "Tap the heart on any listing to keep it here.",
          action: html`<a class="btn btn--primary" href="#/discover">Browse listings</a>`,
        }))}
      </section>`,
    mount(root) {
      wireCommon(root);
      // Removing a favorite on this page takes the card away right away.
      root.addEventListener("favorite-changed", (e) => {
        if (e.detail.on) return;
        const btn = root.querySelector(`[data-fav="${e.detail.id}"]`);
        btn?.closest("[data-card]")?.remove();
        if (!root.querySelector("[data-card]")) window.dispatchEvent(new HashChangeEvent("hashchange"));
      });
    },
  };
}

const ROLE_LABEL = {
  student: "Student", owner: "Business owner", organization: "Club / organization", admin: "Admin",
};

export async function profileView() {
  const p = session.profile;
  return {
    title: "Profile",
    html: html`
      ${pageHead("Profile")}
      <section class="profile">
        <span class="avatar avatar--xl" aria-hidden="true">${initials(p.name)}</span>
        <div>
          <h2>${p.name}</h2>
          <p class="muted">${p.gsu_email}</p>
          <p><span class="chip">${ROLE_LABEL[p.role] || p.role}</span> ${p.is_verified ? html`<span class="chip chip--ok">${icon("check", 14)} Verified GSU student</span>` : ""}</p>
        </div>
      </section>
      <section class="section narrow">
        <h2>Your name</h2>
        <form class="form" data-name-form novalidate>
          <div class="field"><label for="name">Display name</label>
            <input id="name" name="name" value="${p.name}" maxlength="60" required></div>
          <p class="form__error" data-error role="alert" hidden></p>
          <button class="btn btn--primary" type="submit">Save name</button>
        </form>
      </section>
      <section class="section narrow">
        ${p.role === "admin" ? "" : html`<a class="bizrow" href="#/shop"><span class="avatar" aria-hidden="true">${icon("store", 20)}</span>
          <span><strong>My shop</strong><br><span class="muted small">Manage your business, club and listings</span></span></a>`}
        <button class="btn btn--block btn--outline" type="button" data-logout>${icon("logout", 18)} Log out</button>
      </section>`,
    mount(root) {
      const form = $("[data-name-form]", root);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const err = $("[data-error]", form);
        const name = form.name.value.trim();
        if (name.length < 2) { err.textContent = "Please enter your name."; err.hidden = false; return; }
        err.hidden = true;
        const btn = $("button[type=submit]", form);
        setBusy(btn, true, "Saving…");
        try {
          await updateMyName(name);
          try { await updateProfile(auth.currentUser, { displayName: name }); } catch { /* optional */ }
          toast("Name updated");
          const hdr = document.querySelector("[data-me-initials]");
          if (hdr) hdr.textContent = initials(name);
        } catch (ex) { err.textContent = friendlyError(ex); err.hidden = false; }
        setBusy(btn, false);
      });
      $("[data-logout]", root).addEventListener("click", () => logOut());
    },
  };
}
