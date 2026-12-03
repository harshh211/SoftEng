// Messages: the inbox and one chat (FR-9).
import { html, icon, initials, toast, friendlyError, $ } from "../ui.js";
import {
  session, convId, onInbox, getConversation, watchMessages, sendChatMessage, markRead,
  getBusiness, getListing, userName,
} from "../data.js";
import { pageHead, emptyState } from "../components.js";
import { navigate } from "../router.js";

// ---- Keeps a live listener only while a messages page is on screen ----
let stopLive = null;
function live(...unsubscribers) {
  if (stopLive) stopLive();
  stopLive = () => unsubscribers.forEach((off) => off());
}
window.addEventListener("hashchange", () => {
  if (stopLive && !location.hash.startsWith("#/messages")) { stopLive(); stopLive = null; }
});

const bizCache = new Map();
async function businessName(id) {
  if (bizCache.has(id)) return bizCache.get(id);
  const b = await getBusiness(id).catch(() => null);
  const name = b ? b.name : "A business";
  bizCache.set(id, name);
  return name;
}

// Who is on the other end, from my point of view. The starter is a student; the other is the business.
async function otherSide(conv) {
  const me = session.user.uid;
  const biz = await businessName(conv.business_id);
  if (conv.participant_ids[0] === me) return { name: biz, sub: "" };
  return { name: await userName(conv.participant_ids[0]), sub: `About ${biz}` };
}

function when(ts) {
  const d = ts?.toDate ? ts.toDate() : null;
  if (!d) return "";
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return time;
  const day = d.toLocaleDateString([], { month: "short", day: "numeric" });
  return d.getFullYear() === now.getFullYear() ? day : `${day}, ${d.getFullYear()}`;
}

// ---------- Inbox ----------
export async function inboxView() {
  return {
    title: "Messages",
    html: html`
      ${pageHead("Messages", "Chats with sellers and clubs.")}
      <div data-inbox class="convlist"></div>`,
    mount(root) {
      const box = $("[data-inbox]", root);
      let token = 0;
      const draw = async (list) => {
        const my = ++token;
        if (!list.length) {
          box.innerHTML = emptyState({
            title: "No messages yet",
            text: "Open a listing or a club page and tap Message to start a chat.",
            action: html`<a class="btn btn--primary" href="#/discover">Browse Discover</a>`,
          });
          return;
        }
        const rows = await Promise.all(list.map(async (c) => ({ c, who: await otherSide(c) })));
        if (my !== token) return;
        const me = session.user.uid;
        box.innerHTML = html`<ul class="rows">${rows.map(({ c, who }) => {
          const unread = (c.unread_by || []).includes(me);
          return html`<li><a class="convrow ${unread ? "convrow--unread" : ""}" href="#/messages/${c.id}">
            <span class="avatar" aria-hidden="true">${initials(who.name)}</span>
            <span class="convrow__main">
              <span class="convrow__top"><strong>${who.name}</strong><span class="muted small">${when(c.last_message_at)}</span></span>
              ${who.sub ? html`<span class="muted small">${who.sub}</span>` : ""}
              <span class="convrow__preview">${c.last_message}</span>
            </span>
            ${unread ? html`<span class="dot" aria-label="Unread"></span>` : ""}
          </a></li>`;
        })}</ul>`;
      };
      live(onInbox(draw));
    },
  };
}

// ---------- One chat ----------
export async function threadView({ params, query }) {
  const me = session.user.uid;
  const id = params.id;
  let conv = await getConversation(id);
  let business = null;
  let who;

  if (conv) {
    who = await otherSide(conv);
  } else {
    // No chat yet: it starts when the first message is sent. The id must be business_me.
    const bizId = query.biz;
    business = bizId && id === convId(bizId, me) ? await getBusiness(bizId).catch(() => null) : null;
    if (!business || business.status !== "active" || business.owner_id === me) {
      return { title: "Messages", html: emptyState({
        title: "This chat isn't available",
        text: "The business may be gone, or this is your own profile.",
        action: html`<a class="btn btn--primary" href="#/messages">Back to messages</a>`,
      }) };
    }
    who = { name: business.name, sub: "" };
  }

  const listingId = conv ? conv.listing_id : query.listing || null;
  const listing = listingId ? await getListing(listingId).catch(() => null) : null;

  return {
    title: who.name,
    html: html`
      <a class="backlink" href="#/messages">${icon("back", 18)} Messages</a>
      <header class="chathead">
        <span class="avatar" aria-hidden="true">${initials(who.name)}</span>
        <div>
          <h1 class="chathead__name">${who.name}</h1>
          ${who.sub ? html`<p class="muted small">${who.sub}</p>` : ""}
          ${listing ? html`<p class="muted small">About <a href="#/listing/${listing.id}">${listing.title}</a></p>` : ""}
        </div>
      </header>
      <ol class="chat" data-chat aria-live="polite">
        ${conv ? "" : html`<li class="chat__hint muted">Say hello to ${who.name}. They'll see your message in their inbox.</li>`}
      </ol>
      <form class="composer" data-composer>
        <label class="sr-only" for="msg">Message</label>
        <textarea id="msg" name="text" rows="1" maxlength="2000" placeholder="Write a message" required></textarea>
        <button class="btn btn--primary" type="submit" aria-label="Send">${icon("message", 18)} <span>Send</span></button>
      </form>`,
    mount(root) {
      const chat = $("[data-chat]", root);
      const form = $("[data-composer]", root);
      const box = form.text;

      const draw = (messages) => {
        const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 160;
        chat.innerHTML = messages.map((m) => html`
          <li class="bubble ${m.sender_id === me ? "bubble--me" : ""}">
            <span class="bubble__text">${m.text}</span>
            <span class="bubble__time">${when(m.created_at)}</span>
          </li>`).join("");
        if (nearBottom || messages.length) window.scrollTo(0, document.body.scrollHeight);
        // Opening or receiving a message clears the unread dot.
        if (conv && messages.some((m) => m.sender_id !== me)) markRead(conv).catch(() => {});
      };

      if (conv) {
        live(
          watchMessages(conv.id, draw, (err) => toast(friendlyError(err), "error")),
          // Keep my copy of the unread list current so markRead knows what to change.
          onInbox((list) => {
            const fresh = list.find((c) => c.id === conv.id);
            if (fresh) conv = { ...conv, ...fresh };
          }),
        );
      } else {
        live(() => {});
      }

      box.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
      });
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const text = box.value.trim();
        if (!text) return;
        const btn = $("button[type=submit]", form);
        btn.disabled = true;
        try {
          const newId = await sendChatMessage({ conversation: conv, business, listingId, text });
          box.value = "";
          if (!conv) { navigate(`/messages/${newId}`); return; }
        } catch (err) {
          toast(friendlyError(err), "error");
        }
        btn.disabled = false;
        box.focus();
      });
    },
  };
}
