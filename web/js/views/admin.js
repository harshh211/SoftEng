// Admin: review reports on listings (FR-8).
import { html, icon, formatLong, toast, friendlyError, $$ } from "../ui.js";
import {
  getOpenReports, getListing, userName, setListingStatus, resolveReport, REPORT_REASONS, session,
} from "../data.js";
import { pageHead, emptyState, wireCommon, statusChip } from "../components.js";
import { navigate } from "../router.js";

export async function reportsView() {
  if (session.profile?.role !== "admin") {
    return { title: "Not found", html: emptyState({
      title: "This page is for admins",
      action: html`<a class="btn btn--primary" href="#/discover">Back to Discover</a>`,
    }) };
  }
  const reports = await getOpenReports();
  const rows = await Promise.all(reports.map(async (r) => ({
    r,
    listing: await getListing(r.listing_id).catch(() => null),
    who: await userName(r.reporter_id),
  })));

  return {
    title: "Reports",
    html: html`
      ${pageHead("Reports", "Listings students have flagged. Remove the listing or dismiss the report.")}
      ${rows.length ? html`<div class="reports">${rows.map(({ r, listing, who }) => html`
        <section class="panel" data-report="${r.id}">
          <header class="panel__head">
            <div class="panel__title">
              <h2>${listing ? html`<a href="#/listing/${listing.id}">${listing.title}</a>` : "Listing deleted"}</h2>
              <p class="muted small">${REPORT_REASONS[r.reason] || r.reason} · reported by ${who} · ${formatLong(r.created_at)}</p>
            </div>
            ${listing ? statusChip(listing.status) : ""}
          </header>
          ${r.details ? html`<p class="prose">${r.details}</p>` : ""}
          <div class="panel__actions">
            ${listing && listing.status !== "removed" ? html`<button type="button" class="btn btn--small btn--danger" data-remove="${r.id}">${icon("trash", 16)} Remove listing</button>` : ""}
            <button type="button" class="btn btn--small" data-dismiss="${r.id}">${icon("check", 16)} ${listing && listing.status === "removed" ? "Mark as handled" : "Dismiss"}</button>
          </div>
        </section>`)}</div>`
        : emptyState({ title: "No open reports", text: "Nothing needs your attention right now." })}`,
    mount(root) {
      wireCommon(root);
      const again = () => navigate("/admin/reports");
      $$("[data-remove]", root).forEach((b) => b.addEventListener("click", async () => {
        const row = rows.find((x) => x.r.id === b.dataset.remove);
        if (!confirm(`Remove "${row.listing.title}" for breaking the rules?`)) return;
        b.disabled = true;
        try {
          await setListingStatus(row.listing.id, "removed");
          await resolveReport(row.r.id, "removed");
          toast("Listing removed");
          again();
        } catch (err) { toast(friendlyError(err), "error"); b.disabled = false; }
      }));
      $$("[data-dismiss]", root).forEach((b) => b.addEventListener("click", async () => {
        const row = rows.find((x) => x.r.id === b.dataset.dismiss);
        b.disabled = true;
        try {
          await resolveReport(row.r.id, row.listing?.status === "removed" ? "removed" : "dismissed");
          toast("Report closed");
          again();
        } catch (err) { toast(friendlyError(err), "error"); b.disabled = false; }
      }));
    },
  };
}
