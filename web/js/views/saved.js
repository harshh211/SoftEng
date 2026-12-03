// Saved listings (FR-6) and the profile page.
import { html, icon, initials, formatEventRange, toast, friendlyError, setBusy, $ } from "../ui.js";
import {
  loadFavorites, getListing, categoryMap, businessMap, session, updateMyName, setMyAvatar,
  getMyRsvps, getMyFollows, getMyMemberships, getActiveListings,
} from "../data.js";
import { listingCard, grid, emptyState, pageHead, wireCommon } from "../components.js";
import { logOut } from "../auth.js";
import { updateProfile, auth } from "../fb.js";
import { resizeImage, AVATAR } from "../photos.js";
import { navigate } from "../router.js";
import { currentTheme, toggleTheme } from "../theme.js";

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
  const uid = session.user.uid;
  const [rsvps, follows, memberships, businesses, allListings] = await Promise.all([
    getMyRsvps(uid).catch(() => []), getMyFollows(uid).catch(() => []),
    getMyMemberships(uid).catch(() => []), businessMap().catch(() => ({})),
    getActiveListings().catch(() => []),
  ]);
  const going = allListings.filter((l) => rsvps.includes(l.id) && l.type === "event")
    .sort((a, b) => (a.event_start?.seconds || 0) - (b.event_start?.seconds || 0));
  const clubs = memberships.filter((m) => m.status === "approved").map((m) => businesses[m.business_id]).filter(Boolean);
  const pending = memberships.filter((m) => m.status === "pending").map((m) => businesses[m.business_id]).filter(Boolean);
  const following = follows.map((id) => businesses[id]).filter(Boolean);
  const bizLink = (b) => html`<a class="bizrow" href="#/business/${b.id}"><span class="avatar avatar--sm" aria-hidden="true">${initials(b.name)}</span>
    <span><strong>${b.name}</strong><br><span class="muted small">${b.type === "organization" ? "Student organization" : "Student business"}</span></span></a>`;
  return {
    title: "Profile",
    html: html`
      ${pageHead("Profile")}
      <section class="profile">
        <span class="avatar avatar--xl" ${p.profile_photo_url ? "" : 'aria-hidden="true"'}>${p.profile_photo_url
          ? html`<img src="${p.profile_photo_url}" alt="Your profile photo">` : initials(p.name)}</span>
        <div>
          <h2>${p.name}</h2>
          <p class="muted">${p.gsu_email}</p>
          <p><span class="chip">${ROLE_LABEL[p.role] || p.role}</span> ${p.is_verified ? html`<span class="chip chip--ok">${icon("check", 14)} Verified GSU student</span>` : ""}</p>
          <p class="profile__photo">
            <button class="btn btn--small" type="button" data-avatar-add>${p.profile_photo_url ? "Change photo" : "Add a photo"}</button>
            ${p.profile_photo_url ? html`<button class="btn btn--small btn--quiet" type="button" data-avatar-remove>Remove</button>` : ""}
            <input type="file" accept="image/jpeg,image/png,image/webp" hidden data-avatar-input>
          </p>
        </div>
      </section>
      ${going.length ? html`<section class="section narrow"><h2>Events you're going to</h2>
        <ul class="rows">${going.map((l) => html`<li class="row"><div class="row__main"><a class="row__title" href="#/listing/${l.id}">${l.title}</a>
          <p class="muted small">${l.event_start ? formatEventRange(l.event_start) : ""}</p></div></li>`)}</ul></section>` : ""}
      ${clubs.length ? html`<section class="section narrow"><h2>Clubs you've joined</h2>${clubs.map(bizLink)}</section>` : ""}
      ${pending.length ? html`<section class="section narrow"><h2>Waiting for approval</h2>${pending.map(bizLink)}</section>` : ""}
      ${following.length ? html`<section class="section narrow"><h2>Following</h2>${following.map(bizLink)}</section>` : ""}
      <section class="section narrow">
        <a class="bizrow" href="#/orders"><span class="avatar" aria-hidden="true">${icon("cart", 20)}</span>
          <span><strong>My orders</strong><br><span class="muted small">Orders you placed with sellers</span></span></a>
      </section>
      <section class="section narrow">
        <h2>Appearance</h2>
        <button class="btn btn--block" type="button" data-theme-switch aria-pressed="${currentTheme() === "dark" ? "true" : "false"}">
          ${icon(currentTheme() === "dark" ? "sun" : "moon", 18)} ${currentTheme() === "dark" ? "Switch to light mode" : "Switch to dark mode"}</button>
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
        ${p.role === "admin" ? html`<a class="bizrow" href="#/admin/reports"><span class="avatar" aria-hidden="true">${icon("shield", 20)}</span>
          <span><strong>Review reports</strong><br><span class="muted small">Listings students have flagged</span></span></a>` : html`<a class="bizrow" href="#/shop"><span class="avatar" aria-hidden="true">${icon("store", 20)}</span>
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
      const themeBtn = $("[data-theme-switch]", root);
      const paintSwitch = () => {
        const dark = currentTheme() === "dark";
        themeBtn.innerHTML = `${icon(dark ? "sun" : "moon", 18)} ${dark ? "Switch to light mode" : "Switch to dark mode"}`;
        themeBtn.setAttribute("aria-pressed", dark ? "true" : "false");
      };
      themeBtn.addEventListener("click", () => { toggleTheme(); paintSwitch(); });
      const fileInput = $("[data-avatar-input]", root);
      $("[data-avatar-add]", root).addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        fileInput.value = "";
        if (!file) return;
        try {
          await setMyAvatar(await resizeImage(file, AVATAR));
          toast("Photo updated");
          navigate("/profile");
        } catch (ex) { toast(ex.message || friendlyError(ex), "error"); }
      });
      $("[data-avatar-remove]", root)?.addEventListener("click", async () => {
        try { await setMyAvatar(null); toast("Photo removed"); navigate("/profile"); }
        catch (ex) { toast(friendlyError(ex), "error"); }
      });
      $("[data-logout]", root).addEventListener("click", () => logOut());
    },
  };
}
