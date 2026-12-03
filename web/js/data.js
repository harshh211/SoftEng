// All reading and writing of Firestore lives here, so pages stay simple.
// Queries only use filters that firestore.rules and firestore.indexes.json allow.
import {
  db, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, query, where,
  orderBy, limit, serverTimestamp, Timestamp,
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
