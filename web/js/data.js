// All reading and writing of Firestore lives here, so pages stay simple.
// Queries only use filters that firestore.rules and firestore.indexes.json allow.
import {
  db, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, query, where,
  orderBy, limit, serverTimestamp, Timestamp, onSnapshot, writeBatch,
} from "./fb.js";
import { makeKeywords } from "./ui.js";

export const session = {
  user: null,        // Firebase Auth user
  profile: null,     // users/{uid} document data
  favorites: new Set(), // listing ids the user saved
};

const withId = (snap) => ({ id: snap.id, ...snap.data() });

// ---- Small in-memory cache (so moving between pages feels instant) ---------
const TTL = 60 * 1000;
const cache = new Map();
async function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const value = await loader();
  cache.set(key, { at: Date.now(), value });
  return value;
}
export function invalidate(...keys) {
  if (!keys.length) cache.clear();
  else keys.forEach((k) => cache.delete(k));
}

// ---- Categories ------------------------------------------------------------
export async function getCategories() {
  return cached("categories", async () => {
    const snap = await getDocs(collection(db, "categories"));
    return snap.docs.map(withId).sort((a, b) => a.name.localeCompare(b.name));
  });
}
export async function categoryMap() {
  const list = await getCategories();
  return Object.fromEntries(list.map((c) => [c.id, c]));
}

// ---- Businesses --------------------------------------------------------------
export async function getActiveBusinesses() {
  return cached("businesses", async () => {
    const snap = await getDocs(query(collection(db, "businesses"), where("status", "==", "active"), limit(300)));
    return snap.docs.map(withId);
  });
}
export async function businessMap() {
  const list = await getActiveBusinesses();
  return Object.fromEntries(list.map((b) => [b.id, b]));
}
export async function getBusiness(id) {
  const snap = await getDoc(doc(db, "businesses", id));
  return snap.exists() ? withId(snap) : null;
}
export async function getMyBusinesses(uid) {
  const snap = await getDocs(query(collection(db, "businesses"), where("owner_id", "==", uid)));
  return snap.docs.map(withId).sort((a, b) => (b.created_at?.seconds || 0) - (a.created_at?.seconds || 0));
}

export async function saveBusiness(id, data, uid) {
  const fields = {
    type: data.type,
    category_id: data.category_id,
    name: data.name,
    name_lower: data.name.toLowerCase(),
    description: data.description,
    location: data.location,
    contact_info: data.contact_info,
    updated_at: serverTimestamp(),
  };
  if (id) {
    // Type of an existing profile stays the same (listings copy it).
    delete fields.type;
    await updateDoc(doc(db, "businesses", id), fields);
    invalidate("businesses", "listings");
    return id;
  }
  const ref = await addDoc(collection(db, "businesses"), {
    ...fields,
    owner_id: uid,
    logo_url: null,
    status: "active",
    created_at: serverTimestamp(),
  });
  // Creating a business or a club switches the account role (rules allow this).
  const wanted = data.type === "organization" ? "organization" : "owner";
  const current = session.profile?.role;
  if (current && current !== "admin" && current !== wanted && !(current === "organization" && wanted === "owner")) {
    await updateDoc(doc(db, "users", uid), { role: wanted });
    session.profile.role = wanted;
  }
  invalidate("businesses");
  return ref.id;
}

export async function deleteBusiness(id) {
  await deleteDoc(doc(db, "businesses", id));
  invalidate("businesses", "listings");
}

export async function setBusinessStatus(id, status) {
  await updateDoc(doc(db, "businesses", id), { status, updated_at: serverTimestamp() });
  invalidate("businesses", "listings");
}

// ---- Listings --------------------------------------------------------------------
// Browse loads all active listings once and filters in the page. At campus scale
// that is fast and has no index traps. (The keyword indexes are ready for later.)
export async function getActiveListings() {
  return cached("listings", async () => {
    const snap = await getDocs(query(collection(db, "listings"), where("status", "==", "active"), limit(300)));
    return snap.docs.map(withId);
  });
}
export async function getListing(id) {
  const snap = await getDoc(doc(db, "listings", id));
  return snap.exists() ? withId(snap) : null;
}
export async function getBusinessListings(businessId) {
  const snap = await getDocs(query(
    collection(db, "listings"), where("status", "==", "active"), where("business_id", "==", businessId),
    orderBy("created_at", "desc"),
  ));
  return snap.docs.map(withId);
}
export async function getMyListings(uid) {
  const snap = await getDocs(query(
    collection(db, "listings"), where("owner_id", "==", uid), orderBy("created_at", "desc"),
  ));
  return snap.docs.map(withId);
}

export async function saveListing(id, data, business, categoryName) {
  const fields = {
    category_id: data.category_id,
    title: data.title,
    title_lower: data.title.toLowerCase(),
    keywords: makeKeywords(data.title, categoryName),
    description: data.description,
    price: data.price,
    location: data.location,
    photos: data.photo ? [data.photo] : [],
    status: data.status,
    updated_at: serverTimestamp(),
  };
  if (data.availability) fields.availability = data.availability;
  else fields.availability = "";
  if (data.type === "event") {
    fields.event_start = Timestamp.fromDate(data.event_start);
    fields.event_end = data.event_end ? Timestamp.fromDate(data.event_end) : null;
  }
  if (id) {
    await updateDoc(doc(db, "listings", id), fields);
    invalidate("listings");
    return id;
  }
  const ref = await addDoc(collection(db, "listings"), {
    ...fields,
    business_id: business.id,
    owner_id: business.owner_id,
    business_type: business.type,
    type: data.type,
    created_at: serverTimestamp(),
  });
  invalidate("listings");
  return ref.id;
}

export async function setListingStatus(id, status) {
  await updateDoc(doc(db, "listings", id), { status, updated_at: serverTimestamp() });
  invalidate("listings");
}
export async function deleteListing(id) {
  await deleteDoc(doc(db, "listings", id));
  invalidate("listings");
}

// ---- Favorites -------------------------------------------------------------------
export async function loadFavorites(uid) {
  const snap = await getDocs(query(collection(db, "favorites"), where("user_id", "==", uid)));
  session.favorites = new Set(snap.docs.map((d) => d.data().listing_id));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function toggleFavorite(listingId) {
  const uid = session.user.uid;
  const ref = doc(db, "favorites", `${uid}_${listingId}`);
  if (session.favorites.has(listingId)) {
    session.favorites.delete(listingId);
    try { await deleteDoc(ref); } catch (err) { session.favorites.add(listingId); throw err; }
    return false;
  }
  session.favorites.add(listingId);
  try {
    await setDoc(ref, { user_id: uid, listing_id: listingId, created_at: serverTimestamp() });
  } catch (err) { session.favorites.delete(listingId); throw err; }
  return true;
}

// ---- Reviews ---------------------------------------------------------------------
export async function getReviews(listingId) {
  const snap = await getDocs(query(
    collection(db, "reviews"), where("listing_id", "==", listingId), orderBy("created_at", "desc"),
  ));
  return snap.docs.map(withId);
}

export async function saveReview(listing, rating, comment, existing) {
  const uid = session.user.uid;
  const ref = doc(db, "reviews", `${uid}_${listing.id}`);
  if (existing) {
    await updateDoc(ref, { rating, comment, updated_at: serverTimestamp() });
  } else {
    await setDoc(ref, {
      user_id: uid, listing_id: listing.id, business_id: listing.business_id,
      rating, comment, created_at: serverTimestamp(),
    });
  }
}
export async function deleteReview(listingId, userId) {
  await deleteDoc(doc(db, "reviews", `${userId}_${listingId}`));
}

// ---- Users -------------------------------------------------------------------------
const nameCache = new Map();
export async function userName(uid) {
  if (nameCache.has(uid)) return nameCache.get(uid);
  let name = "A student";
  try {
    const snap = await getDoc(doc(db, "users", uid));
    if (snap.exists() && snap.data().name) name = snap.data().name;
  } catch { /* keep the fallback */ }
  nameCache.set(uid, name);
  return name;
}

export async function updateMyName(name) {
  await updateDoc(doc(db, "users", session.user.uid), { name });
  session.profile.name = name;
  nameCache.set(session.user.uid, name);
}

// ---- Recommendations (FR-11) ---------------------------------------------------------
// Simple first version: active listings in the user's most-saved categories
// that they have not saved yet.
export async function recommendedFor(allListings) {
  if (!session.favorites.size) return [];
  const saved = allListings.filter((l) => session.favorites.has(l.id));
  if (!saved.length) return [];
  const counts = new Map();
  saved.forEach((l) => counts.set(l.category_id, (counts.get(l.category_id) || 0) + 1));
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => c);
  return allListings
    .filter((l) => top.includes(l.category_id) && !session.favorites.has(l.id) && l.owner_id !== session.user.uid)
    .filter((l) => l.type !== "event" || (l.event_start?.toDate?.() ?? new Date(0)) >= new Date())
    .slice(0, 6);
}

// ---- RSVPs (FR-7.3) ---------------------------------------------------------------
// Doc ID is {listing_id}_{user_id}. Anyone verified can read them, so the count is
// just the number of docs for the event.
export async function getRsvpInfo(listingId) {
  const snap = await getDocs(query(collection(db, "rsvps"), where("listing_id", "==", listingId)));
  const me = session.user.uid;
  return { count: snap.size, mine: snap.docs.some((d) => d.data().user_id === me) };
}
export async function setRsvp(listingId, going) {
  const uid = session.user.uid;
  const ref = doc(db, "rsvps", `${listingId}_${uid}`);
  if (going) await setDoc(ref, { listing_id: listingId, user_id: uid, created_at: serverTimestamp() });
  else await deleteDoc(ref);
}
export async function getMyRsvps(uid) {
  const snap = await getDocs(query(collection(db, "rsvps"), where("user_id", "==", uid)));
  return snap.docs.map((d) => d.data().listing_id);
}

// ---- Follows ----------------------------------------------------------------------
export async function getFollowInfo(businessId) {
  const snap = await getDocs(query(collection(db, "follows"), where("business_id", "==", businessId)));
  const me = session.user.uid;
  return { count: snap.size, mine: snap.docs.some((d) => d.data().user_id === me) };
}
export async function setFollow(businessId, following) {
  const uid = session.user.uid;
  const ref = doc(db, "follows", `${uid}_${businessId}`);
  if (following) await setDoc(ref, { user_id: uid, business_id: businessId, created_at: serverTimestamp() });
  else await deleteDoc(ref);
}
export async function getMyFollows(uid) {
  const snap = await getDocs(query(collection(db, "follows"), where("user_id", "==", uid)));
  return snap.docs.map((d) => d.data().business_id);
}

// ---- Club membership (FR-10) --------------------------------------------------------
// Doc ID is {business_id}_{user_id}. status: pending -> approved or rejected.
export async function getMembershipInfo(businessId) {
  const uid = session.user.uid;
  const [approved, mine] = await Promise.all([
    getDocs(query(collection(db, "memberships"),
      where("business_id", "==", businessId), where("status", "==", "approved"))),
    getDoc(doc(db, "memberships", `${businessId}_${uid}`)),
  ]);
  return { count: approved.size, mine: mine.exists() ? withId(mine) : null };
}
export async function requestMembership(business) {
  const uid = session.user.uid;
  await setDoc(doc(db, "memberships", `${business.id}_${uid}`), {
    business_id: business.id, owner_id: business.owner_id, user_id: uid,
    status: "pending", requested_at: serverTimestamp(), decided_at: null,
  });
}
// Cancel a request, leave a club, or (as the owner) remove a member.
export async function removeMembership(businessId, userId) {
  await deleteDoc(doc(db, "memberships", `${businessId}_${userId}`));
}
export async function decideMembership(membershipId, status) {
  await updateDoc(doc(db, "memberships", membershipId), { status, decided_at: serverTimestamp() });
}
export async function getMembershipsForOwner(uid) {
  const snap = await getDocs(query(collection(db, "memberships"), where("owner_id", "==", uid)));
  return snap.docs.map(withId).sort((a, b) => (b.requested_at?.seconds || 0) - (a.requested_at?.seconds || 0));
}
export async function getMyMemberships(uid) {
  const snap = await getDocs(query(collection(db, "memberships"), where("user_id", "==", uid)));
  return snap.docs.map(withId);
}

// ---- Reports (FR-8) -----------------------------------------------------------------
export const REPORT_REASONS = {
  fake: "Fake or misleading",
  scam: "Scam",
  inappropriate: "Inappropriate content",
  prohibited_item: "Prohibited item",
  spam: "Spam",
  other: "Something else",
};

export async function getMyReport(listingId) {
  const snap = await getDoc(doc(db, "reports", `${session.user.uid}_${listingId}`));
  return snap.exists() ? withId(snap) : null;
}
export async function submitReport(listingId, reason, details) {
  const uid = session.user.uid;
  const data = {
    reporter_id: uid, listing_id: listingId, reason,
    status: "open", reviewed_by: null, resolution: null, created_at: serverTimestamp(),
  };
  if (details) data.details = details;
  await setDoc(doc(db, "reports", `${uid}_${listingId}`), data);
}
// Admins only.
export async function getOpenReports() {
  const snap = await getDocs(query(collection(db, "reports"), where("status", "==", "open")));
  return snap.docs.map(withId).sort((a, b) => (a.created_at?.seconds || 0) - (b.created_at?.seconds || 0));
}
export async function resolveReport(reportId, resolution) {
  await updateDoc(doc(db, "reports", reportId), {
    status: "resolved", reviewed_by: session.user.uid, resolution,
  });
}

// ---- Messages (FR-9) ----------------------------------------------------------------
// One chat per student per business. The doc ID is {business_id}_{starter_id} and
// participant_ids is [starter, business owner]. A message is always written in the same
// batch that updates the conversation, which is what the rules require.
export const convId = (businessId, starterId) => `${businessId}_${starterId}`;

const inbox = { list: [], unsub: null, listeners: new Set() };
const emitInbox = () => inbox.listeners.forEach((fn) => fn(inbox.list));
const newest = (a, b) => (b.last_message_at?.seconds ?? Infinity) - (a.last_message_at?.seconds ?? Infinity);

// Keeps my conversations up to date for the inbox page and the unread badge.
export function startInbox() {
  stopInbox();
  const uid = session.user.uid;
  inbox.unsub = onSnapshot(
    query(collection(db, "conversations"), where("participant_ids", "array-contains", uid)),
    (snap) => { inbox.list = snap.docs.map(withId).sort(newest); emitInbox(); },
    (err) => console.warn("Inbox:", err.code || err),
  );
}
export function stopInbox() {
  if (inbox.unsub) inbox.unsub();
  inbox.unsub = null;
  inbox.list = [];
  emitInbox();
}
export function onInbox(fn) {
  inbox.listeners.add(fn);
  fn(inbox.list);
  return () => inbox.listeners.delete(fn);
}
export function unreadCount(list = inbox.list) {
  const me = session.user?.uid;
  return list.filter((c) => (c.unread_by || []).includes(me)).length;
}

// Null when there is no chat yet (the rules answer "denied" for a chat that doesn't exist).
export async function getConversation(id) {
  try {
    const snap = await getDoc(doc(db, "conversations", id));
    return snap.exists() ? withId(snap) : null;
  } catch (err) {
    if (err.code === "permission-denied") return null;
    throw err;
  }
}

export function watchMessages(id, onData, onError) {
  return onSnapshot(
    query(collection(db, "conversations", id, "messages"), orderBy("created_at", "asc")),
    (snap) => onData(snap.docs.map(withId)),
    onError,
  );
}

// Sends a message. Starts the chat when `conversation` is null. Returns the conversation id.
export async function sendChatMessage({ conversation, business, listingId, text }) {
  const me = session.user.uid;
  const clean = text.trim();
  if (!clean) return null;
  const preview = clean.length > 200 ? `${clean.slice(0, 199)}…` : clean;
  const id = conversation ? conversation.id : convId(business.id, me);
  const batch = writeBatch(db);
  if (conversation) {
    const other = conversation.participant_ids.find((x) => x !== me);
    batch.update(doc(db, "conversations", id), {
      last_message: preview, last_message_at: serverTimestamp(), unread_by: [other],
    });
  } else {
    batch.set(doc(db, "conversations", id), {
      participant_ids: [me, business.owner_id], business_id: business.id, listing_id: listingId || null,
      last_message: preview, last_message_at: serverTimestamp(), unread_by: [business.owner_id],
    });
  }
  batch.set(doc(collection(db, "conversations", id, "messages")), {
    sender_id: me, text: clean, created_at: serverTimestamp(),
  });
  await batch.commit();
  return id;
}

export async function markRead(conversation) {
  const me = session.user.uid;
  if (!(conversation.unread_by || []).includes(me)) return;
  await updateDoc(doc(db, "conversations", conversation.id), {
    unread_by: conversation.unread_by.filter((x) => x !== me),
  });
}

// ---- Cart (FR-12.1) -----------------------------------------------------------------
// users/{uid}/cart/{listing_id} holds only the listing and a quantity. Prices are always read
// from the listing, so a stale cart can never carry an old price into an order.
const cart = { items: [], unsub: null, listeners: new Set() };
const emitCart = () => cart.listeners.forEach((fn) => fn(cart.items));

export function startCart() {
  stopCart();
  const uid = session.user.uid;
  cart.unsub = onSnapshot(
    collection(db, "users", uid, "cart"),
    (snap) => { cart.items = snap.docs.map(withId); emitCart(); },
    (err) => console.warn("Cart:", err.code || err),
  );
}
export function stopCart() {
  if (cart.unsub) cart.unsub();
  cart.unsub = null;
  cart.items = [];
  emitCart();
}
export function onCart(fn) {
  cart.listeners.add(fn);
  fn(cart.items);
  return () => cart.listeners.delete(fn);
}
export const cartCount = (items = cart.items) => items.reduce((n, i) => n + (i.quantity || 0), 0);
export const cartLine = (listingId) => cart.items.find((i) => i.id === listingId) || null;

export async function addToCart(listing, quantity = 1) {
  const uid = session.user.uid;
  const ref = doc(db, "users", uid, "cart", listing.id);
  const existing = cartLine(listing.id);
  if (existing) {
    await updateDoc(ref, { quantity: Math.min(10, existing.quantity + quantity) });
  } else {
    await setDoc(ref, {
      listing_id: listing.id, business_id: listing.business_id, quantity, added_at: serverTimestamp(),
    });
  }
}
export async function setCartQuantity(listingId, quantity) {
  await updateDoc(doc(db, "users", session.user.uid, "cart", listingId), { quantity });
}
export async function removeFromCart(listingId) {
  await deleteDoc(doc(db, "users", session.user.uid, "cart", listingId));
}

// ---- Orders (FR-12.2) ---------------------------------------------------------------
// Checkout is simulated for now: nothing is charged, the order is a request the seller fulfils
// and the buyer pays in person. The rules check every price against the real listing.
export const ORDER_MAX_ITEMS = 5;

// lines: [{ listing, quantity }] that are still available. Makes one order per business (and per
// 5 items), each in its own batch together with removing those items from the cart.
export async function placeOrders(lines) {
  const uid = session.user.uid;
  const byBiz = new Map();
  lines.forEach((l) => {
    const list = byBiz.get(l.listing.business_id) || [];
    list.push(l);
    byBiz.set(l.listing.business_id, list);
  });
  let placed = 0;
  for (const [businessId, list] of byBiz) {
    const business = await getBusiness(businessId);
    if (!business || business.status !== "active") throw new Error("This seller isn't available right now.");
    for (let i = 0; i < list.length; i += ORDER_MAX_ITEMS) {
      const chunk = list.slice(i, i + ORDER_MAX_ITEMS);
      const items = chunk.map((l) => ({
        listing_id: l.listing.id, title: l.listing.title, price: l.listing.price, quantity: l.quantity,
      }));
      let total = 0;
      items.forEach((it) => { total += it.price * it.quantity; });
      const batch = writeBatch(db);
      batch.set(doc(collection(db, "orders")), {
        buyer_id: uid, business_id: businessId, owner_id: business.owner_id, items, total,
        status: "pending", payment_ref: null, created_at: serverTimestamp(),
      });
      chunk.forEach((l) => batch.delete(doc(db, "users", uid, "cart", l.listing.id)));
      await batch.commit();
      placed += 1;
    }
  }
  return placed;
}

const newestOrder = (a, b) => (b.created_at?.seconds ?? Infinity) - (a.created_at?.seconds ?? Infinity);
export async function getMyOrders(uid) {
  const snap = await getDocs(query(collection(db, "orders"), where("buyer_id", "==", uid)));
  return snap.docs.map(withId).sort(newestOrder);
}
export async function getSellerOrders(uid) {
  const snap = await getDocs(query(collection(db, "orders"), where("owner_id", "==", uid)));
  return snap.docs.map(withId).sort(newestOrder);
}
export async function setOrderStatus(orderId, status) {
  await updateDoc(doc(db, "orders", orderId), { status });
}

export async function getCartItems() {
  const snap = await getDocs(collection(db, "users", session.user.uid, "cart"));
  return snap.docs.map(withId);
}
