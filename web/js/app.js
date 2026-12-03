// Panther City Market: starts the app, watches the sign-in state, and shows the right page.
import { auth, onAuthStateChanged, IS_LOCAL } from "./fb.js";
import { ensureProfile } from "./auth.js";
import { session, loadFavorites, invalidate, startInbox, stopInbox, onInbox, unreadCount,
  startCart, stopCart, onCart, cartCount, startNotes, stopNotes, onNotes, noteUnread } from "./data.js";
import { html, icon, initials, friendlyError, $ } from "./ui.js";
import { parseHash, navigate, compile, buildQuery } from "./router.js";
import { currentTheme, toggleTheme } from "./theme.js";
import { skeletonGrid, emptyState, avatarInner } from "./components.js";
import { loginView, signupView, verifyView } from "./views/auth.js";
import { discoverView, eventsView } from "./views/discover.js";
import { listingView } from "./views/listing.js";
import { businessView } from "./views/business.js";
import { savedView, profileView } from "./views/saved.js";
import { shopView } from "./views/shop.js";
import { businessFormView, listingFormView } from "./views/forms.js";
import { reportsView } from "./views/admin.js";
import { inboxView, threadView } from "./views/messages.js";
import { cartView } from "./views/cart.js";
import { ordersView } from "./views/orders.js";
import { notificationsView } from "./views/notifications.js";

// access: "public" (signed out only), "verify" (signed in, not yet verified), "app" (verified)
const ROUTES = [
  ["/login", loginView, "public"],
  ["/signup", signupView, "public"],
  ["/verify", verifyView, "verify"],
  ["/discover", discoverView, "app", "discover"],
  ["/events", eventsView, "app", "events"],
  ["/saved", savedView, "app", "saved"],
  ["/profile", profileView, "app", "profile"],
  ["/listing/:id", listingView, "app", "discover"],
  ["/business/:id", businessView, "app", "discover"],
  ["/shop", shopView, "app", "shop"],
  ["/shop/business/new", businessFormView, "app", "shop"],
  ["/shop/business/:id/edit", businessFormView, "app", "shop"],
  ["/shop/listing/new", listingFormView, "app", "shop"],
  ["/shop/listing/:id/edit", listingFormView, "app", "shop"],
  ["/admin/reports", reportsView, "app", "profile"],
  ["/messages", inboxView, "app", "messages"],
  ["/messages/:id", threadView, "app", "messages"],
  ["/cart", cartView, "app", "cart"],
  ["/orders", ordersView, "app", "profile"],
  ["/notifications", notificationsView, "app", "notifications"],
].map(([pattern, view, access, nav]) => ({ match: compile(pattern), view, access, nav }));

const NAV = [
  ["discover", "Discover", "compass", "/discover"],
  ["events", "Events", "calendar", "/events"],
  ["saved", "Saved", "heart", "/saved"],
  ["shop", "My shop", "store", "/shop"],
  ["profile", "Profile", "user", "/profile"],
];

const SITE_NAME = "Panther City Market";
const app = document.getElementById("app");
let authReady = false;
let renderToken = 0;
let shellFor = null; // which user the page frame was drawn for
let inboxFor = null; // which user the live message list is running for

function shell(active) {
  return html`
    <header class="topbar">
      <div class="topbar__inner">
        <a class="brand" href="#/discover" aria-label="${SITE_NAME} home">
          <span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="brand__name">${SITE_NAME}</span></a>
        <form class="topsearch" data-topsearch role="search">
          <label class="sr" for="q">Search ${SITE_NAME}</label>
          <span class="topsearch__icon">${icon("search", 20)}</span>
          <input id="q" name="q" type="search" placeholder="Search for braids, tutoring, photo walk…" autocomplete="off">
        </form>
        <div class="topicons">
          <button type="button" class="iconbtn themebtn" data-theme-toggle></button>
          <a class="iconbtn topbar__bell" href="#/notifications" aria-label="Notifications" data-note-link>
            ${icon("bell", 22)}<span class="badge" data-note-badge hidden></span></a>
          <a class="iconbtn topbar__cart" href="#/cart" aria-label="Cart" data-cart-link>
            ${icon("cart", 22)}<span class="badge badge--nori" data-cart-badge hidden></span></a>
          <a class="iconbtn topbar__msg" href="#/messages" aria-label="Messages" data-msg-link>
            ${icon("message", 22)}<span class="badge" data-msg-badge hidden></span></a>
          <a class="avatar avatar--sm topbar__me" href="#/profile" aria-label="Your profile">${avatarInner(session.profile)}</a>
        </div>
      </div>
      <div class="topbar__row2">
        <nav class="topnav" aria-label="Main">
          ${NAV.map(([id, label, , path]) => html`<a href="#${path}" data-nav="${id}" ${id === active ? 'aria-current="page"' : ""}>${label}</a>`)}
        </nav>
      </div>
    </header>
    <main id="main" class="page" tabindex="-1"></main>
    <nav class="tabbar" aria-label="Main">
      ${NAV.map(([id, label, ic, path]) => html`<a href="#${path}" data-nav="${id}" ${id === active ? 'aria-current="page"' : ""}>${icon(ic, 22)}<span>${label}</span></a>`)}
    </nav>`;
}

// The search box in the top bar: searching always lands on Discover.
function wireShell() {
  const form = document.querySelector("[data-topsearch]");
  if (!form) return;
  const input = form.querySelector("input");
  const narrow = window.matchMedia("(max-width: 760px)");
  const setHint = () => { input.placeholder = narrow.matches ? "Search" : "Search for braids, tutoring, photo walk…"; };
  setHint();
  narrow.addEventListener("change", setHint);
  paintThemeButton();
  form.parentElement.querySelector("[data-theme-toggle]")?.addEventListener("click", () => toggleTheme());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = new FormData(form).get("q").toString().trim();
    navigate("/discover" + buildQuery({ q }));
  });
}
// The light / dark button: shows a moon in light mode and a sun in dark mode.
function paintThemeButton() {
  const dark = currentTheme() === "dark";
  document.querySelectorAll("[data-theme-toggle]").forEach((b) => {
    b.innerHTML = icon(dark ? "sun" : "moon", 22);
    b.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    b.setAttribute("aria-pressed", dark ? "true" : "false");
  });
}

window.addEventListener("themechange", paintThemeButton);

// Shows the current search word in the box when you're on Discover.
function syncSearch(path, query) {
  const input = document.getElementById("q");
  if (!input) return;
  input.value = path === "/discover" ? (query.q || "") : "";
}

// Shows how many chats have something new for me.
function updateBadge() {
  const n = session.user ? unreadCount() : 0;
  document.querySelectorAll("[data-msg-badge]").forEach((el) => {
    el.textContent = n > 9 ? "9+" : String(n);
    el.hidden = n === 0;
  });
  document.querySelectorAll("[data-msg-link]").forEach((a) => {
    a.setAttribute("aria-label", n ? `Messages, ${n} unread` : "Messages");
  });
}
onInbox(updateBadge);

function updateCartBadge() {
  const n = session.user ? cartCount() : 0;
  document.querySelectorAll("[data-cart-badge]").forEach((el) => {
    el.textContent = n > 9 ? "9+" : String(n);
    el.hidden = n === 0;
  });
  document.querySelectorAll("[data-cart-link]").forEach((a) => {
    a.setAttribute("aria-label", n ? `Cart, ${n} item${n === 1 ? "" : "s"}` : "Cart");
  });
}
onCart(updateCartBadge);

function updateNoteBadge() {
  const n = session.user ? noteUnread() : 0;
  document.querySelectorAll("[data-note-badge]").forEach((el) => {
    el.textContent = n > 9 ? "9+" : String(n);
    el.hidden = n === 0;
  });
  document.querySelectorAll("[data-note-link]").forEach((a) => {
    a.setAttribute("aria-label", n ? `Notifications, ${n} new` : "Notifications");
  });
}
onNotes(updateNoteBadge);

function setActive(active) {
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.dataset.nav === active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

function pickRoute(path) {
  for (const r of ROUTES) {
    const params = r.match(path);
    if (params) return { ...r, params };
  }
  return null;
}

async function render() {
  if (!authReady) return;
  const my = ++renderToken;
  const { path, query } = parseHash();

  // Which pages is this person allowed to see right now?
  const signedIn = !!session.user;
  const verified = signedIn && session.user.emailVerified && session.profile;
  let found = pickRoute(path);

  if (!signedIn) {
    if (!found || found.access !== "public") return navigate("/login", { replace: true });
  } else if (!verified) {
    if (!found || found.access !== "verify") return navigate("/verify", { replace: true });
  } else if (!found) {
    if (path === "/" || path === "") return navigate("/discover", { replace: true });
  } else if (found.access !== "app") {
    return navigate("/discover", { replace: true });
  }

  // Chats update live (and drive the unread badge) once someone is verified.
  if (verified && inboxFor !== session.user.uid) {
    inboxFor = session.user.uid;
    startInbox();
    startCart();
    startNotes();
  }

  // Page frame
  const bare = !found || found.access !== "app";
  if (bare) {
    shellFor = null;
  } else if (shellFor !== session.user.uid || !$("#main")) {
    app.innerHTML = shell(found.nav);
    shellFor = session.user.uid;
    updateBadge();
    updateCartBadge();
    updateNoteBadge();
    wireShell();
  } else {
    setActive(found.nav);
    const me = document.querySelector(".topbar__me");
    if (me) me.innerHTML = avatarInner(session.profile);
  }
  if (!bare) syncSearch(path, query);

  const host = bare ? app : $("#main");
  if (!found) {
    host.innerHTML = emptyState({
      title: "Page not found", text: "That page doesn't exist.",
      action: html`<a class="btn btn--primary" href="#/discover">Go to Discover</a>`,
    });
    return;
  }

  if (!bare) host.innerHTML = html`<div class="loading">${skeletonGrid(6)}</div>`;

  try {
    const view = await found.view({ params: found.params, query });
    if (my !== renderToken) return; // the person already went somewhere else
    document.title = `${view.title} · Panther City Market`;
    host.innerHTML = view.html;
    if (view.mount) view.mount(host);
    window.scrollTo(0, 0);
    if (!bare) host.focus({ preventScroll: true });
  } catch (err) {
    if (my !== renderToken) return;
    console.error(err);
    const target = bare ? app : host;
    target.innerHTML = emptyState({
      title: "Something went wrong",
      text: friendlyError(err),
      action: html`<button class="btn btn--primary" type="button" data-retry>Try again</button>`,
    });
    target.querySelector("[data-retry]")?.addEventListener("click", () => render());
  }
}

window.addEventListener("hashchange", render);

onAuthStateChanged(auth, async (user) => {
  try {
    session.user = user;
    session.profile = null;
    session.favorites = new Set();
    invalidate();
    shellFor = null;
    if (user) {
      await ensureProfile(user);
      if (user.emailVerified) await loadFavorites(user.uid).catch(() => {});
    } else {
      stopInbox();
      stopCart();
      stopNotes();
      inboxFor = null;
    }
  } catch (err) {
    console.error(err);
  }
  authReady = true;
  // After logging in or out, start from a sensible page.
  const { path } = parseHash();
  let target = null;
  if (!user && path !== "/signup") target = "/login";
  else if (user && ["/login", "/signup", "/", ""].includes(path)) target = user.emailVerified ? "/discover" : "/verify";
  if (target && target !== path) navigate(target, { replace: true });
  else render();
});

if (IS_LOCAL) console.info("Panther City Market is using the local Firebase emulators.");
