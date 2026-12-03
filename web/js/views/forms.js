// Create / edit a business or club, and create / edit a listing.
import { html, icon, toast, friendlyError, setBusy, toLocalInput, $, $$ } from "../ui.js";
import {
  getBusiness, getListing, getMyBusinesses, getCategories, categoryMap, saveBusiness, saveListing, session,
  getListingPhotos, saveListingPhotos,
} from "../data.js";
import { MAX_PHOTOS, PHOTO, THUMB, resizeImage } from "../photos.js";
import { emptyState } from "../components.js";
import { navigate } from "../router.js";

const showErr = (form, msg) => { const b = $("[data-error]", form); b.textContent = msg; b.hidden = !msg; if (msg) b.scrollIntoView({ block: "nearest" }); };
const catOptions = (cats, current) => cats.map((c) => html`<option value="${c.id}" ${c.id === current ? "selected" : ""}>${c.name}</option>`);

// ---------------------------------------------------------------- business
export async function businessFormView({ params }) {
  const editing = !!params.id;
  const [cats, existing] = await Promise.all([getCategories(), editing ? getBusiness(params.id).catch(() => null) : null]);
  if (editing && (!existing || existing.owner_id !== session.user.uid)) {
    return { title: "Not found", html: emptyState({ title: "You can't edit this profile", action: html`<a class="btn" href="#/shop">Back to My shop</a>` }) };
  }
  const b = existing || { type: "business", category_id: cats[0]?.id, name: "", description: "", location: "", contact_info: session.profile.gsu_email };

  return {
    title: editing ? "Edit profile" : "New profile",
    html: html`
      <a class="backlink" href="#/shop">${icon("back", 18)} My shop</a>
      <h1>${editing ? "Edit profile" : "Create a profile"}</h1>
      <form class="form form--wide" novalidate>
        <fieldset class="choice" ${editing ? "disabled" : ""}>
          <legend>What are you creating?</legend>
          <label class="choice__item"><input type="radio" name="type" value="business" ${b.type === "business" ? "checked" : ""}>
            <span><strong>Student business</strong><small>Sell products or services</small></span></label>
          <label class="choice__item"><input type="radio" name="type" value="organization" ${b.type === "organization" ? "checked" : ""}>
            <span><strong>Club or organization</strong><small>Promote the club and post events</small></span></label>
        </fieldset>
        ${editing ? html`<small class="muted">The type can't change after you create the profile.</small>` : ""}
        <div class="field"><label for="name">Name</label>
          <input id="name" name="name" maxlength="80" required value="${b.name}"></div>
        <div class="field"><label for="category">Category</label>
          <select id="category" name="category_id">${catOptions(cats, b.category_id)}</select></div>
        <div class="field"><label for="description">Description</label>
          <textarea id="description" name="description" rows="4" maxlength="2000" placeholder="Tell students what you offer.">${b.description || ""}</textarea></div>
        <div class="field"><label for="location">Where to find you</label>
          <input id="location" name="location" maxlength="200" placeholder="Student Center East" value="${b.location || ""}"></div>
        <div class="field"><label for="contact">Contact info</label>
          <input id="contact" name="contact_info" maxlength="200" value="${b.contact_info || ""}"></div>
        <p class="form__error" data-error role="alert" hidden></p>
        <div class="form__actions">
          <button class="btn btn--primary" type="submit">${editing ? "Save changes" : "Create profile"}</button>
          <a class="btn btn--quiet" href="#/shop">Cancel</a>
        </div>
      </form>`,
    mount(root) {
      const form = $("form", root);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const data = {
          type: editing ? existing.type : fd.get("type"),
          category_id: fd.get("category_id"),
          name: String(fd.get("name")).trim(),
          description: String(fd.get("description")).trim(),
          location: String(fd.get("location")).trim(),
          contact_info: String(fd.get("contact_info")).trim(),
        };
        if (!data.name) return showErr(form, "Give your profile a name.");
        showErr(form, "");
        const btn = $("button[type=submit]", form);
        setBusy(btn, true, "Saving…");
        try {
          const id = await saveBusiness(editing ? params.id : null, data, session.user.uid);
          toast(editing ? "Profile saved" : "Profile created");
          navigate(editing ? "/shop" : `/shop/listing/new?biz=${id}`);
        } catch (err) { showErr(form, friendlyError(err)); setBusy(btn, false); }
      });
    },
  };
}

// ---------------------------------------------------------------- listing
export async function listingFormView({ params, query }) {
  const editing = !!params.id;
  const uid = session.user.uid;
  const [cats, catMap, myBizAll, existing] = await Promise.all([
    getCategories(), categoryMap(), getMyBusinesses(uid), editing ? getListing(params.id).catch(() => null) : null,
  ]);
  const myBiz = myBizAll.filter((b) => b.status === "active");
  const savedPhotos = editing && existing && existing.owner_id === uid ? await getListingPhotos(params.id).catch(() => []) : [];

  if (editing && (!existing || existing.owner_id !== uid)) {
    return { title: "Not found", html: emptyState({ title: "You can't edit this listing", action: html`<a class="btn" href="#/shop">Back to My shop</a>` }) };
  }
  if (editing && existing.status === "removed") {
    return { title: "Removed", html: emptyState({ title: "An admin removed this listing", text: "It can't be edited anymore.", action: html`<a class="btn" href="#/shop">Back to My shop</a>` }) };
  }
  if (!myBiz.length) {
    return { title: "New listing", html: emptyState({
      title: "Create a profile first",
      text: "Listings belong to a business or club.",
      action: html`<a class="btn btn--primary" href="#/shop/business/new">Create a profile</a>`,
    }) };
  }

  const chosenBizId = editing ? existing.business_id : (query.biz && myBiz.some((b) => b.id === query.biz) ? query.biz : myBiz[0].id);
  const l = existing || {
    type: query.type || "product", title: "", description: "", price: "", availability: "", location: "", photos: [], status: "active",
  };
  const startBiz = myBiz.find((b) => b.id === chosenBizId) || myBizAll.find((b) => b.id === chosenBizId);
  if (!existing) l.category_id = startBiz.category_id;
  if (!existing && !l.location) l.location = startBiz.location || "";

  return {
    title: editing ? "Edit listing" : "New listing",
    html: html`
      <a class="backlink" href="#/shop">${icon("back", 18)} My shop</a>
      <h1>${editing ? "Edit listing" : "New listing"}</h1>
      <form class="form form--wide" novalidate>
        <div class="field"><label for="biz">Posting as</label>
          <select id="biz" name="biz" ${editing ? "disabled" : ""}>
            ${(editing ? myBizAll : myBiz).map((b) => html`<option value="${b.id}" data-type="${b.type}" data-cat="${b.category_id}" data-loc="${b.location || ""}" ${b.id === chosenBizId ? "selected" : ""}>${b.name}</option>`)}
          </select></div>
        <fieldset class="choice choice--row" ${editing ? "disabled" : ""}>
          <legend>Type</legend>
          <label class="choice__item"><input type="radio" name="type" value="product" ${l.type === "product" ? "checked" : ""}><span><strong>Product</strong></span></label>
          <label class="choice__item"><input type="radio" name="type" value="service" ${l.type === "service" ? "checked" : ""}><span><strong>Service</strong></span></label>
          <label class="choice__item" data-event-choice><input type="radio" name="type" value="event" ${l.type === "event" ? "checked" : ""}><span><strong>Event</strong></span></label>
        </fieldset>
        <p class="muted small" data-event-note hidden>Only clubs and organizations can post events.</p>
        <div class="field"><label for="title">Title</label>
          <input id="title" name="title" maxlength="100" required value="${l.title}"></div>
        <div class="field"><label for="category">Category</label>
          <select id="category" name="category_id">${catOptions(cats, l.category_id)}</select></div>
        <div class="field"><label for="description">Description</label>
          <textarea id="description" name="description" rows="4" maxlength="4000">${l.description || ""}</textarea></div>
        <div class="field field--half"><label for="price">Price (USD)</label>
          <input id="price" name="price" type="number" inputmode="decimal" min="0" max="100000" step="0.01" required value="${l.price}" placeholder="0 for free"></div>
        <div data-event-fields hidden>
          <div class="field"><label for="start">Starts</label>
            <input id="start" name="event_start" type="datetime-local" value="${toLocalInput(l.event_start)}"></div>
          <div class="field"><label for="end">Ends (optional)</label>
            <input id="end" name="event_end" type="datetime-local" value="${toLocalInput(l.event_end)}"></div>
        </div>
        <div class="field" data-avail><label for="availability">Availability</label>
          <input id="availability" name="availability" maxlength="500" placeholder="Weekdays after 3pm" value="${l.availability || ""}"></div>
        <div class="field"><label for="location">Location</label>
          <input id="location" name="location" maxlength="200" value="${l.location || ""}"></div>
        <div class="field"><label>Photos</label>
          <div class="photopick" data-photopick></div>
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden data-photo-input>
          <small class="muted">Up to ${MAX_PHOTOS}. The first one is the cover. They're resized for you.</small></div>
        <div class="field field--half"><label for="status">Visibility</label>
          <select id="status" name="status">
            <option value="active" ${l.status === "active" ? "selected" : ""}>Live (everyone can see it)</option>
            <option value="hidden" ${l.status === "hidden" ? "selected" : ""}>Hidden (only you)</option>
          </select></div>
        <p class="form__error" data-error role="alert" hidden></p>
        <div class="form__actions">
          <button class="btn btn--primary" type="submit">${editing ? "Save changes" : "Publish"}</button>
          <a class="btn btn--quiet" href="#/shop">Cancel</a>
        </div>
      </form>`,
    mount(root) {
      const form = $("form", root);
      const bizSel = form.biz;
      const typeRadios = $$("input[name=type]", form);
      const current = () => bizSel.selectedOptions[0];
      const currentType = () => (editing ? existing.type : typeRadios.find((r) => r.checked)?.value || "product");

      const sync = () => {
        const isOrg = current().dataset.type === "organization";
        const eventRadio = $("input[value=event]", form);
        eventRadio.disabled = editing || !isOrg;
        $("[data-event-choice]", form).classList.toggle("choice__item--off", eventRadio.disabled);
        $("[data-event-note]", root).hidden = isOrg || editing;
        if (!isOrg && eventRadio.checked) $("input[value=product]", form).checked = true;
        const ev = currentType() === "event";
        $("[data-event-fields]", root).hidden = !ev;
        $("[data-avail]", root).hidden = ev;
      };
      bizSel.addEventListener("change", () => {
        if (!editing) {
          form.category_id.value = current().dataset.cat;
          form.location.value = current().dataset.loc;
        }
        sync();
      });
      typeRadios.forEach((r) => r.addEventListener("change", sync));
      sync();

      // ---- photos ----
      // `photos` holds data URLs. An older listing may have a linked photo instead; it stays until
      // the person adds or removes photos here.
      let photos = savedPhotos.map((p) => p.data);
      let legacy = editing && !photos.length && /^https:\/\//.test(existing.photos?.[0] || "") ? existing.photos[0] : null;
      let touched = false;
      const box = $("[data-photopick]", root);
      const fileInput = $("[data-photo-input]", root);
      const drawPhotos = () => {
        const items = legacy ? [legacy] : photos;
        box.innerHTML = html`
          ${items.map((src, i) => html`
            <figure class="photopick__item">
              <img src="${src}" alt="Photo ${i + 1}" referrerpolicy="no-referrer">
              ${i === 0 ? html`<figcaption class="photopick__cover">Cover</figcaption>`
                : html`<button type="button" class="photopick__btn" data-cover="${i}">Make cover</button>`}
              <button type="button" class="photopick__x" data-del="${i}" aria-label="Remove photo ${i + 1}">${icon("x", 16)}</button>
            </figure>`)}
          ${items.length < MAX_PHOTOS ? html`<button type="button" class="photopick__add" data-add>${icon("plus", 22)}<span>Add photo</span></button>` : ""}`.toString();
        $("[data-add]", box)?.addEventListener("click", () => fileInput.click());
        $$("[data-del]", box).forEach((b) => b.addEventListener("click", () => {
          touched = true;
          if (legacy) legacy = null; else photos.splice(Number(b.dataset.del), 1);
          drawPhotos();
        }));
        $$("[data-cover]", box).forEach((b) => b.addEventListener("click", () => {
          touched = true;
          const [p] = photos.splice(Number(b.dataset.cover), 1);
          photos.unshift(p);
          drawPhotos();
        }));
      };
      fileInput.addEventListener("change", async () => {
        const files = [...fileInput.files].slice(0, MAX_PHOTOS - photos.length);
        fileInput.value = "";
        if (!files.length) return;
        const add = $("[data-add]", box);
        if (add) add.disabled = true;
        for (const f of files) {
          try { photos.push(await resizeImage(f, PHOTO)); touched = true; legacy = null; }
          catch (err) { toast(err.message || friendlyError(err), "error"); }
        }
        drawPhotos();
      });
      drawPhotos();

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const type = currentType();
        const data = {
          type,
          category_id: fd.get("category_id"),
          title: String(fd.get("title")).trim(),
          description: String(fd.get("description")).trim(),
          price: Math.round(Number(fd.get("price")) * 100) / 100,
          availability: String(fd.get("availability") || "").trim(),
          location: String(fd.get("location")).trim(),
          status: fd.get("status"),
        };
        if (!data.title) return showErr(form, "Give your listing a title.");
        if (fd.get("price") === "" || Number.isNaN(data.price) || data.price < 0) return showErr(form, "Enter a price (0 if it's free).");
        if (type === "event") {
          data.event_start = fd.get("event_start") ? new Date(fd.get("event_start")) : null;
          data.event_end = fd.get("event_end") ? new Date(fd.get("event_end")) : null;
          if (!data.event_start) return showErr(form, "Pick a start time for the event.");
          if (data.event_end && data.event_end < data.event_start) return showErr(form, "The event can't end before it starts.");
          data.availability = "";
        }
        showErr(form, "");
        const btn = $("button[type=submit]", form);
        setBusy(btn, true, "Saving…");
        try {
          const biz = (editing ? myBizAll : myBiz).find((b) => b.id === bizSel.value);
          if (touched) data.thumb = photos.length ? await resizeImage(photos[0], THUMB) : "";
          const id = await saveListing(editing ? params.id : null, data, biz, catMap[data.category_id]?.name || "");
          if (touched) {
            try { await saveListingPhotos(id, photos, savedPhotos.length); }
            catch (err) {
              // The listing itself is saved; go to its edit page so the photos can be tried again.
              toast(`Listing saved, but the photos didn't: ${friendlyError(err)}`, "error");
              return navigate(`/shop/listing/${id}/edit`);
            }
          }
          toast(editing ? "Listing saved" : "Listing published");
          navigate(`/listing/${id}`);
        } catch (err) { showErr(form, friendlyError(err)); setBusy(btn, false); }
      });
    },
  };
}
