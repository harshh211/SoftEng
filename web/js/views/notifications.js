// Notifications: new orders, join requests, followers, RSVPs and reports, worked out from existing
// data (see data.js). Opening this page marks everything as seen.
import { html, icon } from "../ui.js";
import { loadNotes, notesSeenAt, markNotesSeen } from "../data.js";
import { pageHead, emptyState } from "../components.js";

const ICONS = { order: "cart", club: "store", follow: "heart", rsvp: "calendar", report: "shield" };

function ago(ms) {
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days} d ago` : new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
}

export async function notificationsView() {
  const list = await loadNotes(true);
  const seen = notesSeenAt(); // what counts as new on this visit
  return {
    title: "Notifications",
    html: html`
      ${pageHead("Notifications", "Orders, join requests, new followers and RSVPs from the last 30 days.")}
      ${list.length
        ? html`<ul class="notelist">${list.map((n) => html`
            <li><a class="noterow ${n.at > seen ? "noterow--new" : ""}" href="#${n.link}" data-note>
              <span class="noterow__ico">${icon(ICONS[n.type] || "bell", 20)}</span>
              <span class="noterow__main">
                <span class="noterow__text">${n.text}</span>
                <span class="muted small">${ago(n.at)}</span>
              </span>
              ${n.at > seen ? html`<span class="dot" aria-label="New"></span>` : ""}
            </a></li>`)}</ul>`
        : emptyState({
          title: "Nothing new",
          text: "You'll see new orders, join requests, followers and RSVPs here.",
          action: html`<a class="btn btn--primary" href="#/discover">Browse Discover</a>`,
        })}`,
    mount() {
      markNotesSeen().catch((err) => console.error(err));
    },
  };
}
