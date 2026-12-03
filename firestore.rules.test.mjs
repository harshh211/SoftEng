// Tests for firestore.rules, run against the local Firestore emulator.
//
//   npm install          (once)
//   npm run test:rules
//
// Each test describes one thing a user should or shouldn't be able to do.
// When you add rules for a new collection, add tests for it here too.

import { readFileSync } from "node:fs";
import { test, before, beforeEach, after, describe } from "node:test";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, query, where, getDocs,
  serverTimestamp, Timestamp, writeBatch,
} from "firebase/firestore";

let testEnv;

// ---------- Test users ----------
const ALICE = { uid: "alice", email: "alice@student.gsu.edu" };   // owns a business
const CLUB = { uid: "club", email: "club@student.gsu.edu" };      // owns an organization
const BOB = { uid: "bob", email: "bob@student.gsu.edu" };         // ordinary student
const ADMIN = { uid: "admin1", email: "admin@gsu.edu" };

// A Firestore client signed in as `user`. Pass overrides to fake an unverified or non-GSU account.
function as(user, tokenOverrides = {}) {
  return testEnv
    .authenticatedContext(user.uid, { email: user.email, email_verified: true, ...tokenOverrides })
    .firestore();
}

// ---------- Valid documents (tests change one field to break them) ----------
function newBusiness(overrides = {}) {
  return {
    owner_id: ALICE.uid,
    type: "business",
    category_id: "beauty",
    name: "Braids by Alice",
    name_lower: "braids by alice",
    description: "Box braids and twists near campus.",
    location: "Student Center East",
    contact_info: "@braidsbyalice",
    logo_url: null,
    status: "active",
    created_at: serverTimestamp(),
    ...overrides,
  };
}

function newListing(overrides = {}) {
  return {
    business_id: "aliceBiz",
    owner_id: ALICE.uid,
    business_type: "business",
    category_id: "beauty",
    type: "service",
    title: "Box Braids",
    title_lower: "box braids",
    keywords: ["box", "braids", "beauty"],
    description: "Medium knotless box braids, hair included.",
    price: 120,
    availability: "Weekends",
    location: "Student Center East",
    photos: [],
    status: "active",
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
    ...overrides,
  };
}

function newFavorite(user, listingId = "activeListing", overrides = {}) {
  return { user_id: user.uid, listing_id: listingId, created_at: serverTimestamp(), ...overrides };
}

function newReview(user, overrides = {}) {
  return {
    user_id: user.uid,
    listing_id: "activeListing",
    business_id: "aliceBiz",
    rating: 5,
    comment: "Great braids, would book again!",
    created_at: serverTimestamp(),
    ...overrides,
  };
}

function newRsvp(user, listingId = "eventListing", overrides = {}) {
  return { listing_id: listingId, user_id: user.uid, created_at: serverTimestamp(), ...overrides };
}

function newFollow(user, businessId = "aliceBiz", overrides = {}) {
  return { user_id: user.uid, business_id: businessId, created_at: serverTimestamp(), ...overrides };
}

function newMembership(user, overrides = {}) {
  return {
    business_id: "clubOrg", owner_id: CLUB.uid, user_id: user.uid,
    status: "pending", requested_at: serverTimestamp(), decided_at: null,
    ...overrides,
  };
}

function newReport(user, overrides = {}) {
  return {
    reporter_id: user.uid, listing_id: "activeListing", reason: "scam", details: "Asked me to pay first.",
    status: "open", reviewed_by: null, resolution: null, created_at: serverTimestamp(),
    ...overrides,
  };
}

// ---------- Cart and order helpers ----------
const cartItem = (listingId = "productListing", overrides = {}) => ({
  listing_id: listingId, business_id: "aliceBiz", quantity: 1, added_at: serverTimestamp(), ...overrides,
});
const cartDoc = (user, listingId = "productListing") => doc(as(user), "users", user.uid, "cart", listingId);

const PRODUCT = { listing_id: "productListing", title: "Hair Care Bundle", price: 25, quantity: 2 };
const SERVICE = { listing_id: "activeListing", title: "Box Braids", price: 120, quantity: 1 };

function newOrder(user, overrides = {}) {
  return {
    buyer_id: user.uid, business_id: "aliceBiz", owner_id: ALICE.uid,
    items: [PRODUCT], total: 50, status: "pending", payment_ref: null, created_at: serverTimestamp(),
    ...overrides,
  };
}

// A status change on an order also records who made it and when.
const orderChange = (user, status, extra = {}) => ({ status, updated_at: serverTimestamp(), updated_by: user.uid, ...extra });

// ---------- photo helpers ----------
const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ";
const newPhoto = (user, overrides = {}) => ({ listing_id: "activeListing", owner_id: user.uid, index: 0, data: JPEG, ...overrides });
const photoDoc = (user, id = "activeListing_0") => doc(as(user), "photos", id);

async function seedOrder(overrides = {}) {
  await seed("orders", "order1", newOrder(BOB, overrides));
}

// ---------- Messaging helpers ----------
// BOB chats with CLUB (the owner of clubOrg); the conversation ID is clubOrg_bob.
function newConversation(user, overrides = {}) {
  return {
    participant_ids: [user.uid, CLUB.uid], business_id: "clubOrg", listing_id: null,
    last_message: "Hi! Is this still open?", last_message_at: serverTimestamp(), unread_by: [CLUB.uid],
    ...overrides,
  };
}

function newMessage(user, overrides = {}) {
  return { sender_id: user.uid, text: "Hi! Is this still open?", created_at: serverTimestamp(), ...overrides };
}

// Starts a chat the way the app does: the conversation and its first message in one batch.
function startChat(user, convOverrides = {}, msgOverrides = {}, convId = `clubOrg_${user.uid}`) {
  const db = as(user);
  const batch = writeBatch(db);
  batch.set(doc(db, "conversations", convId), newConversation(user, convOverrides));
  batch.set(doc(db, "conversations", convId, "messages", "m1"), newMessage(user, msgOverrides));
  return batch.commit();
}

// An existing chat between BOB and CLUB with one message from BOB (CLUB has it unread).
async function seedChat(overrides = {}) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "conversations", "clubOrg_bob"), newConversation(BOB, overrides));
    await setDoc(doc(db, "conversations", "clubOrg_bob", "messages", "m1"), newMessage(BOB));
  });
}

let messageCount = 1;

// A reply or follow-up in an existing chat: update the conversation and add the message together.
function sendMessage(user, text = "Yes, come by at 6!", convOverrides = {}, msgOverrides = {}) {
  const db = as(user);
  const other = user.uid === BOB.uid ? CLUB.uid : BOB.uid;
  const batch = writeBatch(db);
  batch.update(doc(db, "conversations", "clubOrg_bob"), {
    last_message: text, last_message_at: serverTimestamp(), unread_by: [other], ...convOverrides,
  });
  batch.set(doc(db, "conversations", "clubOrg_bob", "messages", `m${++messageCount}`),
    newMessage(user, { text, ...msgOverrides }));
  return batch.commit();
}

// Writes a favorite or review directly, with rules turned off, so a test can start from one.
async function seed(path, id, data) {
  await testEnv.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), path, id), data));
}

// ---------- Setup ----------
before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: "demo-bento-rules-test",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
});

after(async () => {
  await testEnv?.cleanup();
});

// Fresh data before every test, written with rules turned off.
beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const user = (u, role) => setDoc(doc(db, "users", u.uid), {
      name: u.uid, gsu_email: u.email, role, is_verified: true,
      profile_photo_url: null, created_at: serverTimestamp(),
    });
    await user(ALICE, "owner");
    await user(CLUB, "organization");
    await user(BOB, "student");
    await user(ADMIN, "admin");

    await setDoc(doc(db, "categories", "beauty"), { name: "Beauty", description: "" });
    await setDoc(doc(db, "categories", "clubs-social"), { name: "Clubs", description: "" });

    await setDoc(doc(db, "businesses", "aliceBiz"), newBusiness());
    await setDoc(doc(db, "businesses", "suspendedBiz"), newBusiness({ status: "suspended" }));
    await setDoc(doc(db, "businesses", "clubOrg"), newBusiness({
      owner_id: CLUB.uid, type: "organization", category_id: "clubs-social",
      name: "Chess Club", name_lower: "chess club",
    }));

    await setDoc(doc(db, "listings", "activeListing"), newListing());
    await setDoc(doc(db, "listings", "hiddenListing"), newListing({ status: "hidden" }));
    await setDoc(doc(db, "listings", "removedListing"), newListing({ status: "removed" }));
    await setDoc(doc(db, "listings", "productListing"), newListing({
      type: "product", title: "Hair Care Bundle", title_lower: "hair care bundle", price: 25,
    }));
    await setDoc(doc(db, "listings", "eventListing"), newListing({
      business_id: "clubOrg", owner_id: CLUB.uid, business_type: "organization",
      category_id: "clubs-social", type: "event", title: "Chess Night", title_lower: "chess night",
      price: 0, event_start: Timestamp.fromDate(new Date("2030-01-01T18:00:00Z")),
    }));
  });
});

// ---------- users ----------
describe("users", () => {
  test("a user can switch themselves from student to owner", async () => {
    await assertSucceeds(updateDoc(doc(as(BOB), "users", BOB.uid), { role: "owner" }));
  });

  test("a user cannot make themselves admin", async () => {
    await assertFails(updateDoc(doc(as(BOB), "users", BOB.uid), { role: "admin" }));
  });

  test("a user cannot edit someone else's profile", async () => {
    await assertFails(updateDoc(doc(as(BOB), "users", ALICE.uid), { name: "hacked" }));
  });

  test("a user can record when they last looked at their notifications, only on their own profile", async () => {
    await assertSucceeds(updateDoc(doc(as(BOB), "users", BOB.uid), { notifications_seen_at: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(BOB), "users", ALICE.uid), { notifications_seen_at: serverTimestamp() }));
  });

  test("a profile photo must be a small JPEG, or null", async () => {
    await assertSucceeds(updateDoc(doc(as(BOB), "users", BOB.uid), { profile_photo_url: JPEG }));
    await assertSucceeds(updateDoc(doc(as(BOB), "users", BOB.uid), { profile_photo_url: null }));
    await assertFails(updateDoc(doc(as(BOB), "users", BOB.uid), { profile_photo_url: "https://example.com/me.png" }));
    await assertFails(updateDoc(doc(as(BOB), "users", BOB.uid), { profile_photo_url: "data:image/svg+xml;base64,PHN2Zz4=" }));
    await assertFails(updateDoc(doc(as(BOB), "users", BOB.uid), { profile_photo_url: JPEG + "A".repeat(30000) }));
    await assertFails(updateDoc(doc(as(BOB), "users", BOB.uid), { profile_photo_url: 5 }));
  });

  test("an admin can change anyone's role", async () => {
    await assertSucceeds(updateDoc(doc(as(ADMIN), "users", BOB.uid), { role: "admin" }));
  });
});

// ---------- businesses ----------
describe("businesses", () => {
  test("a verified student can create their own business", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "businesses", "bobBiz"),
      newBusiness({ owner_id: BOB.uid, name: "Bob's Photos", name_lower: "bob's photos" })));
  });

  test("an organization profile can be created too", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "businesses", "bobClub"),
      newBusiness({ owner_id: BOB.uid, type: "organization", name: "Film Club", name_lower: "film club" })));
  });

  test("cannot create a business owned by someone else", async () => {
    await assertFails(setDoc(doc(as(BOB), "businesses", "fake"), newBusiness({ owner_id: ALICE.uid })));
  });

  test("an unverified email cannot create a business", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "businesses", "bobBiz"),
      newBusiness({ owner_id: BOB.uid })));
  });

  test("a non-GSU email cannot create a business", async () => {
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "businesses", "eveBiz"),
      newBusiness({ owner_id: outsider.uid })));
  });

  test("cannot create a business that starts out suspended or with a bad type", async () => {
    await assertFails(setDoc(doc(as(BOB), "businesses", "b1"), newBusiness({ owner_id: BOB.uid, status: "suspended" })));
    await assertFails(setDoc(doc(as(BOB), "businesses", "b2"), newBusiness({ owner_id: BOB.uid, type: "store" })));
  });

  test("cannot use a category that doesn't exist", async () => {
    await assertFails(setDoc(doc(as(BOB), "businesses", "b1"),
      newBusiness({ owner_id: BOB.uid, category_id: "no-such-category" })));
  });

  test("cannot add fields that aren't in the data model", async () => {
    await assertFails(setDoc(doc(as(BOB), "businesses", "b1"),
      newBusiness({ owner_id: BOB.uid, verified_badge: true })));
  });

  test("any verified student can view an active business", async () => {
    await assertSucceeds(getDoc(doc(as(BOB), "businesses", "aliceBiz")));
  });

  test("a suspended business is visible to its owner and admins only", async () => {
    await assertFails(getDoc(doc(as(BOB), "businesses", "suspendedBiz")));
    await assertSucceeds(getDoc(doc(as(ALICE), "businesses", "suspendedBiz")));
    await assertSucceeds(getDoc(doc(as(ADMIN), "businesses", "suspendedBiz")));
  });

  test("the owner can edit their profile", async () => {
    await assertSucceeds(updateDoc(doc(as(ALICE), "businesses", "aliceBiz"),
      { description: "Now doing locs too!", updated_at: serverTimestamp() }));
  });

  test("someone else cannot edit the profile", async () => {
    await assertFails(updateDoc(doc(as(BOB), "businesses", "aliceBiz"), { description: "hacked" }));
  });

  test("the owner cannot change status or hand the business to someone else", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "businesses", "suspendedBiz"), { status: "active" }));
    await assertFails(updateDoc(doc(as(ALICE), "businesses", "aliceBiz"), { owner_id: BOB.uid }));
  });

  test("an admin can suspend a business but not rewrite it", async () => {
    await assertSucceeds(updateDoc(doc(as(ADMIN), "businesses", "aliceBiz"), { status: "suspended" }));
    await assertFails(updateDoc(doc(as(ADMIN), "businesses", "aliceBiz"), { name: "Renamed" }));
  });

  test("owner or admin can delete; others cannot", async () => {
    await assertFails(deleteDoc(doc(as(BOB), "businesses", "aliceBiz")));
    await assertSucceeds(deleteDoc(doc(as(ALICE), "businesses", "aliceBiz")));
    await assertSucceeds(deleteDoc(doc(as(ADMIN), "businesses", "clubOrg")));
  });
});

// ---------- listings ----------
describe("listings", () => {
  test("the owner of an active business can create a listing", async () => {
    await assertSucceeds(setDoc(doc(as(ALICE), "listings", "new1"), newListing()));
  });

  test("the cover photo kept on the listing must be small", async () => {
    await assertSucceeds(setDoc(doc(as(ALICE), "listings", "p1"), newListing({ photos: [JPEG] })));
    await assertFails(setDoc(doc(as(ALICE), "listings", "p2"), newListing({ photos: [JPEG + "A".repeat(30000)] })));
    await assertFails(setDoc(doc(as(ALICE), "listings", "p3"), newListing({ photos: [5] })));
  });

  test("cannot create a listing on someone else's business", async () => {
    await assertFails(setDoc(doc(as(BOB), "listings", "new1"), newListing({ owner_id: BOB.uid })));
    await assertFails(setDoc(doc(as(BOB), "listings", "new2"), newListing()));
  });

  test("cannot create a listing on a suspended business", async () => {
    await assertFails(setDoc(doc(as(ALICE), "listings", "new1"), newListing({ business_id: "suspendedBiz" })));
  });

  test("business_type must match the business", async () => {
    await assertFails(setDoc(doc(as(ALICE), "listings", "new1"), newListing({ business_type: "organization" })));
  });

  test("price must be a number from 0 up", async () => {
    await assertFails(setDoc(doc(as(ALICE), "listings", "n1"), newListing({ price: -5 })));
    await assertFails(setDoc(doc(as(ALICE), "listings", "n2"), newListing({ price: "120" })));
    await assertSucceeds(setDoc(doc(as(ALICE), "listings", "n3"), newListing({ price: 0 })));
  });

  test("title_lower must match title", async () => {
    await assertFails(setDoc(doc(as(ALICE), "listings", "n1"), newListing({ title_lower: "something else" })));
  });

  test("no more than 10 photos", async () => {
    const photos = Array.from({ length: 11 }, (_, i) => `https://example.com/${i}.jpg`);
    await assertFails(setDoc(doc(as(ALICE), "listings", "n1"), newListing({ photos })));
  });

  test("cannot create a listing that is already removed", async () => {
    await assertFails(setDoc(doc(as(ALICE), "listings", "n1"), newListing({ status: "removed" })));
  });

  test("organizations can post events with a start time", async () => {
    const start = Timestamp.fromDate(new Date("2026-11-20T18:00:00-05:00"));
    const end = Timestamp.fromDate(new Date("2026-11-20T20:00:00-05:00"));
    const event = newListing({
      business_id: "clubOrg", owner_id: CLUB.uid, business_type: "organization",
      category_id: "clubs-social", type: "event", title: "Chess Night", title_lower: "chess night",
      price: 0, event_start: start, event_end: end,
    });
    await assertSucceeds(setDoc(doc(as(CLUB), "listings", "event1"), event));
    await assertFails(setDoc(doc(as(CLUB), "listings", "event2"), { ...event, event_start: null }));
    await assertFails(setDoc(doc(as(CLUB), "listings", "event3"), { ...event, event_end: Timestamp.fromDate(new Date("2026-11-19")) }));
  });

  test("a business (not an organization) cannot post events", async () => {
    await assertFails(setDoc(doc(as(ALICE), "listings", "n1"), newListing({
      type: "event", event_start: Timestamp.fromDate(new Date("2026-11-20")),
    })));
  });

  test("active listings are visible; hidden ones only to the owner", async () => {
    await assertSucceeds(getDoc(doc(as(BOB), "listings", "activeListing")));
    await assertFails(getDoc(doc(as(BOB), "listings", "hiddenListing")));
    await assertSucceeds(getDoc(doc(as(ALICE), "listings", "hiddenListing")));
    await assertSucceeds(getDoc(doc(as(ADMIN), "listings", "hiddenListing")));
  });

  test("browse queries must filter to active listings", async () => {
    const listings = collection(as(BOB), "listings");
    await assertSucceeds(getDocs(query(listings, where("status", "==", "active"))));
    await assertFails(getDocs(listings));
  });

  test("an owner can list all of their own listings", async () => {
    const mine = query(collection(as(ALICE), "listings"), where("owner_id", "==", ALICE.uid));
    await assertSucceeds(getDocs(mine));
  });

  test("the owner can edit and hide their listing", async () => {
    const ref = doc(as(ALICE), "listings", "activeListing");
    await assertSucceeds(updateDoc(ref, { price: 110, updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref, { status: "hidden", updated_at: serverTimestamp() }));
  });

  test("edits must set updated_at to the server time", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "listings", "activeListing"), { price: 110 }));
  });

  test("someone else cannot edit the listing", async () => {
    await assertFails(updateDoc(doc(as(BOB), "listings", "activeListing"),
      { price: 1, updated_at: serverTimestamp() }));
  });

  test("the owner cannot mark a listing removed, or edit one an admin removed", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "listings", "activeListing"),
      { status: "removed", updated_at: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(ALICE), "listings", "removedListing"),
      { status: "active", updated_at: serverTimestamp() }));
  });

  test("the owner cannot move a listing to another business", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "listings", "activeListing"),
      { business_id: "suspendedBiz", updated_at: serverTimestamp() }));
  });

  test("an admin can remove a listing but not edit its content", async () => {
    const ref = doc(as(ADMIN), "listings", "activeListing");
    await assertFails(updateDoc(ref, { title: "x", title_lower: "x", updated_at: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref, { status: "removed", updated_at: serverTimestamp() }));
  });

  test("owner or admin can delete; others cannot", async () => {
    await assertFails(deleteDoc(doc(as(BOB), "listings", "activeListing")));
    await assertSucceeds(deleteDoc(doc(as(ALICE), "listings", "activeListing")));
    await assertSucceeds(deleteDoc(doc(as(ADMIN), "listings", "hiddenListing")));
  });
});

// ---------- favorites ----------
describe("favorites", () => {
  test("a verified student can save a listing", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "favorites", "bob_activeListing"), newFavorite(BOB)));
  });

  test("the document ID must be user_id + _ + listing_id", async () => {
    await assertFails(setDoc(doc(as(BOB), "favorites", "anything"), newFavorite(BOB)));
    await assertFails(setDoc(doc(as(BOB), "favorites", "bob_hiddenListing"), newFavorite(BOB)));
  });

  test("cannot save a favorite for someone else", async () => {
    await assertFails(setDoc(doc(as(BOB), "favorites", "alice_activeListing"), newFavorite(ALICE)));
  });

  test("cannot save a listing that doesn't exist", async () => {
    await assertFails(setDoc(doc(as(BOB), "favorites", "bob_nope"), newFavorite(BOB, "nope")));
  });

  test("only user_id, listing_id and created_at are allowed", async () => {
    await assertFails(setDoc(doc(as(BOB), "favorites", "bob_activeListing"),
      newFavorite(BOB, "activeListing", { note: "mine" })));
  });

  test("created_at must be the server time", async () => {
    await assertFails(setDoc(doc(as(BOB), "favorites", "bob_activeListing"),
      newFavorite(BOB, "activeListing", { created_at: Timestamp.fromDate(new Date("2020-01-01")) })));
  });

  test("unverified and non-GSU accounts cannot save favorites", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "favorites", "bob_activeListing"), newFavorite(BOB)));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "favorites", "eve_activeListing"), newFavorite(outsider)));
  });

  test("you can only read your own favorites", async () => {
    await seed("favorites", "bob_activeListing", newFavorite(BOB));
    await assertSucceeds(getDoc(doc(as(BOB), "favorites", "bob_activeListing")));
    await assertFails(getDoc(doc(as(ALICE), "favorites", "bob_activeListing")));
    await assertFails(getDoc(doc(as(ADMIN), "favorites", "bob_activeListing")));
  });

  test("a user can list their own favorites with a user_id query", async () => {
    await seed("favorites", "bob_activeListing", newFavorite(BOB));
    await assertSucceeds(getDocs(query(collection(as(BOB), "favorites"), where("user_id", "==", BOB.uid))));
    await assertFails(getDocs(query(collection(as(BOB), "favorites"), where("user_id", "==", ALICE.uid))));
  });

  test("favorites cannot be edited", async () => {
    await seed("favorites", "bob_activeListing", newFavorite(BOB));
    await assertFails(updateDoc(doc(as(BOB), "favorites", "bob_activeListing"), { created_at: serverTimestamp() }));
  });

  test("only the owner of the favorite can remove it", async () => {
    await seed("favorites", "bob_activeListing", newFavorite(BOB));
    await assertFails(deleteDoc(doc(as(ALICE), "favorites", "bob_activeListing")));
    await assertSucceeds(deleteDoc(doc(as(BOB), "favorites", "bob_activeListing")));
  });
});

// ---------- reviews ----------
describe("reviews", () => {
  test("a verified student can review an active listing", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "reviews", "bob_activeListing"), newReview(BOB)));
  });

  test("a rating alone is enough (the comment is optional)", async () => {
    const { comment, ...ratingOnly } = newReview(BOB);
    await assertSucceeds(setDoc(doc(as(BOB), "reviews", "bob_activeListing"), ratingOnly));
  });

  test("the document ID must be user_id + _ + listing_id", async () => {
    await assertFails(setDoc(doc(as(BOB), "reviews", "anything"), newReview(BOB)));
  });

  test("one review per person per listing", async () => {
    const ref = doc(as(BOB), "reviews", "bob_activeListing");
    await assertSucceeds(setDoc(ref, newReview(BOB)));
    await assertFails(setDoc(ref, newReview(BOB, { rating: 1 })));
  });

  test("rating must be a whole number from 1 to 5", async () => {
    const ref = doc(as(BOB), "reviews", "bob_activeListing");
    for (const rating of [0, 6, 3.5, -1, "5"]) {
      await assertFails(setDoc(ref, newReview(BOB, { rating })));
    }
    for (const rating of [1, 3, 5]) {
      await assertSucceeds(setDoc(ref, newReview(BOB, { rating })));
      await testEnv.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), "reviews", "bob_activeListing")));
    }
  });

  test("a comment can be up to 2000 characters, not more", async () => {
    await assertFails(setDoc(doc(as(BOB), "reviews", "bob_activeListing"),
      newReview(BOB, { comment: "x".repeat(2001) })));
    await assertSucceeds(setDoc(doc(as(BOB), "reviews", "bob_activeListing"),
      newReview(BOB, { comment: "x".repeat(2000) })));
  });

  test("you cannot review your own listing", async () => {
    await assertFails(setDoc(doc(as(ALICE), "reviews", "alice_activeListing"), newReview(ALICE)));
  });

  test("you can only review active listings", async () => {
    await assertFails(setDoc(doc(as(BOB), "reviews", "bob_hiddenListing"),
      newReview(BOB, { listing_id: "hiddenListing" })));
    await assertFails(setDoc(doc(as(BOB), "reviews", "bob_removedListing"),
      newReview(BOB, { listing_id: "removedListing" })));
    await assertFails(setDoc(doc(as(BOB), "reviews", "bob_nope"),
      newReview(BOB, { listing_id: "nope" })));
  });

  test("business_id must be the listing's business", async () => {
    await assertFails(setDoc(doc(as(BOB), "reviews", "bob_activeListing"),
      newReview(BOB, { business_id: "clubOrg" })));
  });

  test("cannot write a review as someone else", async () => {
    await assertFails(setDoc(doc(as(BOB), "reviews", "club_activeListing"), newReview(CLUB)));
  });

  test("cannot add fields that aren't in the data model, or backdate created_at", async () => {
    await assertFails(setDoc(doc(as(BOB), "reviews", "bob_activeListing"), newReview(BOB, { verified: true })));
    await assertFails(setDoc(doc(as(BOB), "reviews", "bob_activeListing"),
      newReview(BOB, { created_at: Timestamp.fromDate(new Date("2020-01-01")) })));
  });

  test("unverified and non-GSU accounts cannot review", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "reviews", "bob_activeListing"), newReview(BOB)));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "reviews", "eve_activeListing"), newReview(outsider)));
  });

  test("any verified student can read reviews; others cannot", async () => {
    await seed("reviews", "bob_activeListing", newReview(BOB));
    await assertSucceeds(getDoc(doc(as(CLUB), "reviews", "bob_activeListing")));
    await assertSucceeds(getDoc(doc(as(ALICE), "reviews", "bob_activeListing")));
    await assertFails(getDoc(doc(as(CLUB, { email_verified: false }), "reviews", "bob_activeListing")));
  });

  test("a listing's reviews can be queried", async () => {
    await seed("reviews", "bob_activeListing", newReview(BOB));
    await assertSucceeds(getDocs(query(collection(as(CLUB), "reviews"), where("listing_id", "==", "activeListing"))));
  });

  test("the author can edit rating and comment (with updated_at)", async () => {
    await seed("reviews", "bob_activeListing", newReview(BOB));
    const ref = doc(as(BOB), "reviews", "bob_activeListing");
    await assertSucceeds(updateDoc(ref, { rating: 3, comment: "Changed my mind.", updated_at: serverTimestamp() }));
  });

  test("an edit must set updated_at to the server time and keep a valid rating", async () => {
    await seed("reviews", "bob_activeListing", newReview(BOB));
    const ref = doc(as(BOB), "reviews", "bob_activeListing");
    await assertFails(updateDoc(ref, { rating: 3 }));
    await assertFails(updateDoc(ref, { rating: 9, updated_at: serverTimestamp() }));
  });

  test("an edit cannot change who wrote it, which listing it is for, or when it was made", async () => {
    await seed("reviews", "bob_activeListing", newReview(BOB));
    const ref = doc(as(BOB), "reviews", "bob_activeListing");
    await assertFails(updateDoc(ref, { user_id: ALICE.uid, updated_at: serverTimestamp() }));
    await assertFails(updateDoc(ref, { listing_id: "hiddenListing", updated_at: serverTimestamp() }));
    await assertFails(updateDoc(ref, { business_id: "clubOrg", updated_at: serverTimestamp() }));
    await assertFails(updateDoc(ref, { created_at: serverTimestamp(), updated_at: serverTimestamp() }));
  });

  test("someone else cannot edit the review, not even an admin", async () => {
    await seed("reviews", "bob_activeListing", newReview(BOB));
    await assertFails(updateDoc(doc(as(ALICE), "reviews", "bob_activeListing"), { rating: 1, updated_at: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(ADMIN), "reviews", "bob_activeListing"), { rating: 1, updated_at: serverTimestamp() }));
  });

  test("the author or an admin can delete a review; others cannot", async () => {
    await seed("reviews", "bob_activeListing", newReview(BOB));
    await assertFails(deleteDoc(doc(as(ALICE), "reviews", "bob_activeListing")));
    await assertSucceeds(deleteDoc(doc(as(BOB), "reviews", "bob_activeListing")));
    await seed("reviews", "bob_activeListing", newReview(BOB));
    await assertSucceeds(deleteDoc(doc(as(ADMIN), "reviews", "bob_activeListing")));
  });
});

// ---------- rsvps ----------
describe("rsvps", () => {
  test("a verified student can RSVP to an active event", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "rsvps", "eventListing_bob"), newRsvp(BOB)));
  });

  test("the doc ID must be listing_user, and the user must be you", async () => {
    await assertFails(setDoc(doc(as(BOB), "rsvps", "wrong-id"), newRsvp(BOB)));
    await assertFails(setDoc(doc(as(BOB), "rsvps", "eventListing_club"), newRsvp(CLUB)));
  });

  test("you can only RSVP to active events, not other listings", async () => {
    await assertFails(setDoc(doc(as(BOB), "rsvps", "activeListing_bob"), newRsvp(BOB, "activeListing")));
    await assertFails(setDoc(doc(as(BOB), "rsvps", "nope_bob"), newRsvp(BOB, "nope")));
    await seed("listings", "hiddenEvent", newListing({
      business_id: "clubOrg", owner_id: CLUB.uid, business_type: "organization",
      category_id: "clubs-social", type: "event", status: "hidden",
      event_start: Timestamp.fromDate(new Date("2030-01-01T18:00:00Z")),
    }));
    await assertFails(setDoc(doc(as(BOB), "rsvps", "hiddenEvent_bob"), newRsvp(BOB, "hiddenEvent")));
  });

  test("cannot add extra fields or backdate created_at", async () => {
    await assertFails(setDoc(doc(as(BOB), "rsvps", "eventListing_bob"), newRsvp(BOB, "eventListing", { vip: true })));
    await assertFails(setDoc(doc(as(BOB), "rsvps", "eventListing_bob"),
      newRsvp(BOB, "eventListing", { created_at: Timestamp.fromDate(new Date("2020-01-01")) })));
  });

  test("unverified and non-GSU accounts cannot RSVP", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "rsvps", "eventListing_bob"), newRsvp(BOB)));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "rsvps", "eventListing_eve"), newRsvp(outsider)));
  });

  test("verified students can read and count RSVPs for an event", async () => {
    await seed("rsvps", "eventListing_bob", newRsvp(BOB));
    await assertSucceeds(getDocs(query(collection(as(ALICE), "rsvps"), where("listing_id", "==", "eventListing"))));
    await assertSucceeds(getDocs(query(collection(as(BOB), "rsvps"), where("user_id", "==", BOB.uid))));
    await assertFails(getDoc(doc(as(ALICE, { email_verified: false }), "rsvps", "eventListing_bob")));
  });

  test("RSVPs cannot be edited", async () => {
    await seed("rsvps", "eventListing_bob", newRsvp(BOB));
    await assertFails(updateDoc(doc(as(BOB), "rsvps", "eventListing_bob"), { listing_id: "activeListing" }));
  });

  test("you can cancel your own RSVP, not someone else's", async () => {
    await seed("rsvps", "eventListing_bob", newRsvp(BOB));
    await assertFails(deleteDoc(doc(as(ALICE), "rsvps", "eventListing_bob")));
    await assertSucceeds(deleteDoc(doc(as(BOB), "rsvps", "eventListing_bob")));
  });
});

// ---------- follows ----------
describe("follows", () => {
  test("a verified student can follow an active business", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "follows", "bob_aliceBiz"), newFollow(BOB)));
    await assertSucceeds(setDoc(doc(as(BOB), "follows", "bob_clubOrg"), newFollow(BOB, "clubOrg")));
  });

  test("cannot follow your own business, a suspended one, or one that doesn't exist", async () => {
    await assertFails(setDoc(doc(as(ALICE), "follows", "alice_aliceBiz"), newFollow(ALICE)));
    await assertFails(setDoc(doc(as(BOB), "follows", "bob_suspendedBiz"), newFollow(BOB, "suspendedBiz")));
    await assertFails(setDoc(doc(as(BOB), "follows", "bob_nope"), newFollow(BOB, "nope")));
  });

  test("the doc ID must be user_business, and the user must be you", async () => {
    await assertFails(setDoc(doc(as(BOB), "follows", "whatever"), newFollow(BOB)));
    await assertFails(setDoc(doc(as(BOB), "follows", "club_aliceBiz"), newFollow(CLUB)));
  });

  test("unverified and non-GSU accounts cannot follow", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "follows", "bob_aliceBiz"), newFollow(BOB)));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "follows", "eve_aliceBiz"), newFollow(outsider)));
  });

  test("verified students can read follows (follower counts, my follows)", async () => {
    await seed("follows", "bob_aliceBiz", newFollow(BOB));
    await assertSucceeds(getDocs(query(collection(as(CLUB), "follows"), where("business_id", "==", "aliceBiz"))));
    await assertSucceeds(getDocs(query(collection(as(BOB), "follows"), where("user_id", "==", BOB.uid))));
    await assertFails(getDoc(doc(as(CLUB, { email_verified: false }), "follows", "bob_aliceBiz")));
  });

  test("you can unfollow, but not remove someone else's follow; no edits", async () => {
    await seed("follows", "bob_aliceBiz", newFollow(BOB));
    await assertFails(updateDoc(doc(as(BOB), "follows", "bob_aliceBiz"), { business_id: "clubOrg" }));
    await assertFails(deleteDoc(doc(as(ALICE), "follows", "bob_aliceBiz")));
    await assertSucceeds(deleteDoc(doc(as(BOB), "follows", "bob_aliceBiz")));
  });
});

// ---------- memberships ----------
describe("memberships", () => {
  test("a student can request to join an organization", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "memberships", "clubOrg_bob"), newMembership(BOB)));
  });

  test("cannot join a regular business or your own club", async () => {
    await assertFails(setDoc(doc(as(BOB), "memberships", "aliceBiz_bob"),
      newMembership(BOB, { business_id: "aliceBiz", owner_id: ALICE.uid })));
    await assertFails(setDoc(doc(as(CLUB), "memberships", "clubOrg_club"), newMembership(CLUB)));
  });

  test("owner_id must be the organization's real owner", async () => {
    await assertFails(setDoc(doc(as(BOB), "memberships", "clubOrg_bob"), newMembership(BOB, { owner_id: BOB.uid })));
  });

  test("a request must start as pending, and cannot be pre-approved", async () => {
    await assertFails(setDoc(doc(as(BOB), "memberships", "clubOrg_bob"), newMembership(BOB, { status: "approved" })));
    await assertFails(setDoc(doc(as(BOB), "memberships", "clubOrg_bob"),
      newMembership(BOB, { decided_at: serverTimestamp() })));
  });

  test("the doc ID must be business_user, and the user must be you", async () => {
    await assertFails(setDoc(doc(as(BOB), "memberships", "anything"), newMembership(BOB)));
    await assertFails(setDoc(doc(as(BOB), "memberships", "clubOrg_alice"), newMembership(ALICE)));
  });

  test("unverified accounts cannot request membership", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "memberships", "clubOrg_bob"), newMembership(BOB)));
  });

  test("the member and the owner can read a pending request; others cannot", async () => {
    await seed("memberships", "clubOrg_bob", newMembership(BOB));
    await assertSucceeds(getDoc(doc(as(BOB), "memberships", "clubOrg_bob")));
    await assertSucceeds(getDoc(doc(as(CLUB), "memberships", "clubOrg_bob")));
    await assertSucceeds(getDoc(doc(as(ADMIN), "memberships", "clubOrg_bob")));
    await assertFails(getDoc(doc(as(ALICE), "memberships", "clubOrg_bob")));
  });

  test("everyone verified can read approved members, but not pending ones", async () => {
    await seed("memberships", "clubOrg_bob", newMembership(BOB, { status: "approved", decided_at: serverTimestamp() }));
    await assertSucceeds(getDocs(query(collection(as(ALICE), "memberships"),
      where("business_id", "==", "clubOrg"), where("status", "==", "approved"))));
    await assertFails(getDocs(query(collection(as(ALICE), "memberships"), where("business_id", "==", "clubOrg"))));
  });

  test("the owner can query their requests; a member can query their own", async () => {
    await seed("memberships", "clubOrg_bob", newMembership(BOB));
    await assertSucceeds(getDocs(query(collection(as(CLUB), "memberships"), where("owner_id", "==", CLUB.uid))));
    await assertSucceeds(getDocs(query(collection(as(BOB), "memberships"), where("user_id", "==", BOB.uid))));
  });

  test("only the organization's owner can approve or reject", async () => {
    await seed("memberships", "clubOrg_bob", newMembership(BOB));
    const approve = { status: "approved", decided_at: serverTimestamp() };
    await assertFails(updateDoc(doc(as(BOB), "memberships", "clubOrg_bob"), approve));
    await assertFails(updateDoc(doc(as(ALICE), "memberships", "clubOrg_bob"), approve));
    await assertSucceeds(updateDoc(doc(as(CLUB), "memberships", "clubOrg_bob"), approve));
  });

  test("the owner can reject, but only to approved or rejected, and nothing else may change", async () => {
    await seed("memberships", "clubOrg_bob", newMembership(BOB));
    const ref = doc(as(CLUB), "memberships", "clubOrg_bob");
    await assertFails(updateDoc(ref, { status: "pending", decided_at: serverTimestamp() }));
    await assertFails(updateDoc(ref, { status: "approved" }));
    await assertFails(updateDoc(ref, { status: "approved", decided_at: serverTimestamp(), user_id: ALICE.uid }));
    await assertFails(updateDoc(ref, { status: "approved", decided_at: serverTimestamp(), owner_id: BOB.uid }));
    await assertSucceeds(updateDoc(ref, { status: "rejected", decided_at: serverTimestamp() }));
  });

  test("the member can cancel or leave; the owner can remove; others cannot", async () => {
    await seed("memberships", "clubOrg_bob", newMembership(BOB));
    await assertFails(deleteDoc(doc(as(ALICE), "memberships", "clubOrg_bob")));
    await assertSucceeds(deleteDoc(doc(as(BOB), "memberships", "clubOrg_bob")));
    await seed("memberships", "clubOrg_bob", newMembership(BOB));
    await assertSucceeds(deleteDoc(doc(as(CLUB), "memberships", "clubOrg_bob")));
  });
});

// ---------- reports ----------
describe("reports", () => {
  test("a student can report an active listing they don't own", async () => {
    await assertSucceeds(setDoc(doc(as(BOB), "reports", "bob_activeListing"), newReport(BOB)));
  });

  test("the reason must be from the list, and 'other' needs details", async () => {
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_activeListing"), newReport(BOB, { reason: "boring" })));
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_activeListing"), newReport(BOB, { reason: "other", details: "" })));
    await assertSucceeds(setDoc(doc(as(BOB), "reports", "bob_activeListing"),
      newReport(BOB, { reason: "other", details: "Photos are stolen." })));
  });

  test("details can be left out for a listed reason, but not be too long", async () => {
    const noDetails = newReport(BOB);
    delete noDetails.details;
    await assertSucceeds(setDoc(doc(as(BOB), "reports", "bob_activeListing"), noDetails));
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_activeListing"),
      newReport(BOB, { details: "x".repeat(1001) })));
  });

  test("cannot report your own listing, a hidden one, or one that doesn't exist", async () => {
    await assertFails(setDoc(doc(as(ALICE), "reports", "alice_activeListing"), newReport(ALICE)));
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_hiddenListing"), newReport(BOB, { listing_id: "hiddenListing" })));
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_nope"), newReport(BOB, { listing_id: "nope" })));
  });

  test("a report starts open with no reviewer or resolution", async () => {
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_activeListing"), newReport(BOB, { status: "resolved" })));
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_activeListing"), newReport(BOB, { resolution: "dismissed" })));
    await assertFails(setDoc(doc(as(BOB), "reports", "bob_activeListing"), newReport(BOB, { reviewed_by: ADMIN.uid })));
  });

  test("the doc ID must be reporter_listing, and the reporter must be you", async () => {
    await assertFails(setDoc(doc(as(BOB), "reports", "anything"), newReport(BOB)));
    await assertFails(setDoc(doc(as(BOB), "reports", "club_activeListing"), newReport(CLUB)));
  });

  test("unverified and non-GSU accounts cannot report", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "reports", "bob_activeListing"), newReport(BOB)));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "reports", "eve_activeListing"), newReport(outsider)));
  });

  test("only the reporter and admins can read a report", async () => {
    await seed("reports", "bob_activeListing", newReport(BOB));
    await assertSucceeds(getDoc(doc(as(BOB), "reports", "bob_activeListing")));
    await assertSucceeds(getDoc(doc(as(ADMIN), "reports", "bob_activeListing")));
    await assertFails(getDoc(doc(as(ALICE), "reports", "bob_activeListing")));
    await assertFails(getDoc(doc(as(CLUB), "reports", "bob_activeListing")));
  });

  test("an admin can list open reports; a student cannot", async () => {
    await seed("reports", "bob_activeListing", newReport(BOB));
    await assertSucceeds(getDocs(query(collection(as(ADMIN), "reports"), where("status", "==", "open"))));
    await assertFails(getDocs(query(collection(as(BOB), "reports"), where("status", "==", "open"))));
    await assertSucceeds(getDocs(query(collection(as(BOB), "reports"), where("reporter_id", "==", BOB.uid))));
  });

  test("only an admin can close a report, as the reviewer, with a valid decision", async () => {
    await seed("reports", "bob_activeListing", newReport(BOB));
    const close = { status: "resolved", reviewed_by: ADMIN.uid, resolution: "removed" };
    await assertFails(updateDoc(doc(as(BOB), "reports", "bob_activeListing"), close));
    await assertFails(updateDoc(doc(as(ADMIN), "reports", "bob_activeListing"), { ...close, reviewed_by: BOB.uid }));
    await assertFails(updateDoc(doc(as(ADMIN), "reports", "bob_activeListing"), { ...close, resolution: "ignored" }));
    await assertFails(updateDoc(doc(as(ADMIN), "reports", "bob_activeListing"), { ...close, reason: "spam" }));
    await assertSucceeds(updateDoc(doc(as(ADMIN), "reports", "bob_activeListing"), close));
  });

  test("a resolved report cannot be reopened or changed", async () => {
    await seed("reports", "bob_activeListing", newReport(BOB, {
      status: "resolved", reviewed_by: ADMIN.uid, resolution: "dismissed",
    }));
    await assertFails(updateDoc(doc(as(ADMIN), "reports", "bob_activeListing"),
      { status: "resolved", reviewed_by: ADMIN.uid, resolution: "removed" }));
  });

  test("only an admin can delete a report", async () => {
    await seed("reports", "bob_activeListing", newReport(BOB));
    await assertFails(deleteDoc(doc(as(BOB), "reports", "bob_activeListing")));
    await assertSucceeds(deleteDoc(doc(as(ADMIN), "reports", "bob_activeListing")));
  });
});

// ---------- conversations ----------
describe("conversations", () => {
  test("a student can start a chat with a club owner (conversation + first message)", async () => {
    await assertSucceeds(startChat(BOB));
  });

  test("a chat can start from a listing of that business", async () => {
    await assertSucceeds(startChat(BOB, { listing_id: "eventListing" }));
  });

  test("the listing must belong to the same business", async () => {
    await assertFails(startChat(BOB, { listing_id: "activeListing" }));
    await assertFails(startChat(BOB, { listing_id: "nope" }));
  });

  test("the other person must be the real owner of the business", async () => {
    await assertFails(startChat(BOB, { participant_ids: [BOB.uid, ALICE.uid] }));
    await assertFails(startChat(BOB, { participant_ids: [BOB.uid, ALICE.uid], unread_by: [ALICE.uid] }));
  });

  test("you cannot start a chat with yourself, or as someone else", async () => {
    await assertFails(startChat(CLUB, { participant_ids: [CLUB.uid, CLUB.uid], unread_by: [CLUB.uid] }));
    await assertFails(startChat(BOB, { participant_ids: [ALICE.uid, CLUB.uid] }, {}, "clubOrg_alice"));
  });

  test("the doc ID must be business_starter", async () => {
    await assertFails(startChat(BOB, {}, {}, "random-id"));
    await assertFails(startChat(BOB, {}, {}, "clubOrg_club"));
  });

  test("cannot chat with a suspended business or one that doesn't exist", async () => {
    await assertFails(startChat(BOB, { business_id: "suspendedBiz", participant_ids: [BOB.uid, ALICE.uid], unread_by: [ALICE.uid] },
      {}, "suspendedBiz_bob"));
    await assertFails(startChat(BOB, { business_id: "nope" }, {}, "nope_bob"));
  });

  test("the first conversation must mark only the owner as unread, with the server time", async () => {
    await assertFails(startChat(BOB, { unread_by: [] }));
    await assertFails(startChat(BOB, { unread_by: [BOB.uid] }));
    await assertFails(startChat(BOB, { last_message_at: Timestamp.fromDate(new Date("2020-01-01")) }));
  });

  test("the preview must be 1 to 200 characters, and no extra fields", async () => {
    await assertFails(startChat(BOB, { last_message: "" }));
    await assertFails(startChat(BOB, { last_message: "x".repeat(201) }));
    await assertFails(startChat(BOB, { pinned: true }));
  });

  test("unverified and non-GSU accounts cannot start a chat", async () => {
    const unverified = as(BOB, { email_verified: false });
    await assertFails(setDoc(doc(unverified, "conversations", "clubOrg_bob"), newConversation(BOB)));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "conversations", "clubOrg_eve"),
      newConversation(outsider)));
  });

  test("only the two people in a chat can read it, not even an admin", async () => {
    await seedChat();
    await assertSucceeds(getDoc(doc(as(BOB), "conversations", "clubOrg_bob")));
    await assertSucceeds(getDoc(doc(as(CLUB), "conversations", "clubOrg_bob")));
    await assertFails(getDoc(doc(as(ALICE), "conversations", "clubOrg_bob")));
    await assertFails(getDoc(doc(as(ADMIN), "conversations", "clubOrg_bob")));
    await assertFails(getDoc(doc(as(BOB, { email_verified: false }), "conversations", "clubOrg_bob")));
  });

  test("you can list your own chats, but not someone else's", async () => {
    await seedChat();
    const mine = (u) => query(collection(as(u), "conversations"), where("participant_ids", "array-contains", u.uid));
    await assertSucceeds(getDocs(mine(BOB)));
    await assertSucceeds(getDocs(mine(CLUB)));
    await assertFails(getDocs(query(collection(as(ALICE), "conversations"),
      where("participant_ids", "array-contains", BOB.uid))));
    await assertFails(getDocs(collection(as(ALICE), "conversations")));
  });

  test("either person can send a message (conversation update + message together)", async () => {
    await seedChat();
    await assertSucceeds(sendMessage(CLUB));
    await assertSucceeds(sendMessage(BOB, "Great, see you then"));
  });

  test("sending must mark the other person (and only them) as unread", async () => {
    await seedChat();
    await assertFails(sendMessage(CLUB, "hi", { unread_by: [] }));
    await assertFails(sendMessage(CLUB, "hi", { unread_by: [CLUB.uid] }));
    await assertFails(sendMessage(CLUB, "hi", { unread_by: [BOB.uid, CLUB.uid] }));
  });

  test("sending cannot change who is in the chat or anything else", async () => {
    await seedChat();
    await assertFails(sendMessage(CLUB, "hi", { participant_ids: [BOB.uid, ALICE.uid] }));
    await assertFails(sendMessage(CLUB, "hi", { business_id: "aliceBiz" }));
    await assertFails(sendMessage(CLUB, "hi", { listing_id: "eventListing" }));
  });

  test("an outsider cannot send into someone else's chat", async () => {
    await seedChat();
    await assertFails(sendMessage(ALICE, "hi", { unread_by: [BOB.uid] }));
    await assertFails(sendMessage(ADMIN, "hi", { unread_by: [BOB.uid] }));
  });

  test("a participant can mark the chat as read", async () => {
    await seedChat();
    await assertSucceeds(updateDoc(doc(as(CLUB), "conversations", "clubOrg_bob"), { unread_by: [] }));
  });

  test("marking read can only remove yourself from the unread list", async () => {
    await seedChat();
    await assertFails(updateDoc(doc(as(CLUB), "conversations", "clubOrg_bob"), { unread_by: [CLUB.uid, BOB.uid] }));
    await assertFails(updateDoc(doc(as(BOB), "conversations", "clubOrg_bob"), { unread_by: [] }));
    await assertFails(updateDoc(doc(as(CLUB), "conversations", "clubOrg_bob"), { unread_by: [BOB.uid] }));
    await assertFails(updateDoc(doc(as(ALICE), "conversations", "clubOrg_bob"), { unread_by: [] }));
  });

  test("chats cannot be deleted", async () => {
    await seedChat();
    await assertFails(deleteDoc(doc(as(BOB), "conversations", "clubOrg_bob")));
    await assertFails(deleteDoc(doc(as(CLUB), "conversations", "clubOrg_bob")));
    await assertFails(deleteDoc(doc(as(ADMIN), "conversations", "clubOrg_bob")));
  });
});

// ---------- messages ----------
describe("messages", () => {
  test("only the two people in a chat can read its messages", async () => {
    await seedChat();
    const messages = (u) => collection(as(u), "conversations", "clubOrg_bob", "messages");
    await assertSucceeds(getDocs(messages(BOB)));
    await assertSucceeds(getDocs(messages(CLUB)));
    await assertFails(getDocs(messages(ALICE)));
    await assertFails(getDocs(messages(ADMIN)));
    await assertFails(getDoc(doc(as(ALICE), "conversations", "clubOrg_bob", "messages", "m1")));
  });

  test("a message must be written together with the conversation update", async () => {
    await seedChat();
    await assertFails(setDoc(doc(as(CLUB), "conversations", "clubOrg_bob", "messages", "m2"), newMessage(CLUB)));
  });

  test("the sender must be you", async () => {
    await seedChat();
    await assertFails(sendMessage(CLUB, "hi", {}, { sender_id: BOB.uid }));
  });

  test("text must be 1 to 2000 characters", async () => {
    await seedChat();
    await assertFails(sendMessage(CLUB, "ok", {}, { text: "" }));
    await assertFails(sendMessage(CLUB, "ok", {}, { text: "x".repeat(2001) }));
    await assertSucceeds(sendMessage(CLUB, "ok", {}, { text: "x".repeat(2000) }));
  });

  test("no extra fields, and created_at must be the server time", async () => {
    await seedChat();
    await assertFails(sendMessage(CLUB, "ok", {}, { read: true }));
    await assertFails(sendMessage(CLUB, "ok", {}, { created_at: Timestamp.fromDate(new Date("2020-01-01")) }));
  });

  test("an outsider cannot add a message to someone else's chat", async () => {
    await seedChat();
    const db = as(ALICE);
    const batch = writeBatch(db);
    batch.update(doc(db, "conversations", "clubOrg_bob"),
      { last_message: "hi", last_message_at: serverTimestamp(), unread_by: [BOB.uid] });
    batch.set(doc(db, "conversations", "clubOrg_bob", "messages", "m2"), newMessage(ALICE));
    await assertFails(batch.commit());
  });

  test("messages cannot be edited or deleted", async () => {
    await seedChat();
    await assertFails(updateDoc(doc(as(BOB), "conversations", "clubOrg_bob", "messages", "m1"), { text: "edited" }));
    await assertFails(deleteDoc(doc(as(BOB), "conversations", "clubOrg_bob", "messages", "m1")));
    await assertFails(deleteDoc(doc(as(ADMIN), "conversations", "clubOrg_bob", "messages", "m1")));
  });
});

// ---------- cart ----------
describe("cart", () => {
  test("a student can add a product or a service to their cart", async () => {
    await assertSucceeds(setDoc(cartDoc(BOB), cartItem()));
    await assertSucceeds(setDoc(cartDoc(BOB, "activeListing"), cartItem("activeListing", { quantity: 3 })));
  });

  test("the doc ID must be the listing ID, and business_id must match the listing", async () => {
    await assertFails(setDoc(doc(as(BOB), "users", "bob", "cart", "other"), cartItem()));
    await assertFails(setDoc(cartDoc(BOB), cartItem("productListing", { business_id: "clubOrg" })));
  });

  test("cannot add events, hidden or removed listings, ones that don't exist, or your own", async () => {
    await assertFails(setDoc(cartDoc(BOB, "eventListing"), cartItem("eventListing", { business_id: "clubOrg" })));
    await assertFails(setDoc(cartDoc(BOB, "hiddenListing"), cartItem("hiddenListing")));
    await assertFails(setDoc(cartDoc(BOB, "removedListing"), cartItem("removedListing")));
    await assertFails(setDoc(cartDoc(BOB, "nope"), cartItem("nope")));
    await assertFails(setDoc(cartDoc(ALICE), cartItem()));
  });

  test("quantity must be a whole number from 1 to 10", async () => {
    await assertFails(setDoc(cartDoc(BOB), cartItem("productListing", { quantity: 0 })));
    await assertFails(setDoc(cartDoc(BOB), cartItem("productListing", { quantity: 11 })));
    await assertFails(setDoc(cartDoc(BOB), cartItem("productListing", { quantity: 1.5 })));
    await assertSucceeds(setDoc(cartDoc(BOB), cartItem("productListing", { quantity: 10 })));
  });

  test("no extra fields, and added_at must be the server time", async () => {
    await assertFails(setDoc(cartDoc(BOB), cartItem("productListing", { price: 1 })));
    await assertFails(setDoc(cartDoc(BOB), cartItem("productListing",
      { added_at: Timestamp.fromDate(new Date("2020-01-01")) })));
  });

  test("you can only use your own cart", async () => {
    await assertFails(setDoc(doc(as(BOB), "users", "alice", "cart", "productListing"), cartItem()));
  });

  test("unverified and non-GSU accounts cannot add to a cart", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "users", "bob", "cart", "productListing"), cartItem()));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(cartDoc(outsider), cartItem()));
  });

  test("only the owner of a cart can read it, not even an admin", async () => {
    await seed("users/bob/cart", "productListing", cartItem());
    await assertSucceeds(getDoc(cartDoc(BOB)));
    await assertSucceeds(getDocs(collection(as(BOB), "users", "bob", "cart")));
    await assertFails(getDoc(doc(as(ALICE), "users", "bob", "cart", "productListing")));
    await assertFails(getDoc(doc(as(ADMIN), "users", "bob", "cart", "productListing")));
    await assertFails(getDocs(collection(as(ALICE), "users", "bob", "cart")));
  });

  test("you can change the quantity, and nothing else", async () => {
    await seed("users/bob/cart", "productListing", cartItem());
    await assertSucceeds(updateDoc(cartDoc(BOB), { quantity: 4 }));
    await assertFails(updateDoc(cartDoc(BOB), { quantity: 0 }));
    await assertFails(updateDoc(cartDoc(BOB), { quantity: 11 }));
    await assertFails(updateDoc(cartDoc(BOB), { listing_id: "activeListing" }));
    await assertFails(updateDoc(cartDoc(BOB), { business_id: "clubOrg" }));
    await assertFails(updateDoc(doc(as(ALICE), "users", "bob", "cart", "productListing"), { quantity: 2 }));
  });

  test("you can remove your own cart items, not someone else's", async () => {
    await seed("users/bob/cart", "productListing", cartItem());
    await assertFails(deleteDoc(doc(as(ALICE), "users", "bob", "cart", "productListing")));
    await assertSucceeds(deleteDoc(cartDoc(BOB)));
  });
});

// ---------- orders ----------
describe("orders", () => {
  const place = (user, overrides) => setDoc(doc(as(user), "orders", "order1"), newOrder(user, overrides));

  test("a student can place an order for items at the listed price", async () => {
    await assertSucceeds(place(BOB));
  });

  test("an order can have 2 items", async () => {
    await assertSucceeds(place(BOB, { items: [PRODUCT, SERVICE], total: 170 }));
  });

  test("an order can have 3 items", async () => {
    const three = Array(3).fill({ ...PRODUCT, quantity: 1 });
    await assertSucceeds(place(BOB, { items: three, total: 75 }));
  });

  test("an order can have 5 items", async () => {
    const five = Array(5).fill({ ...PRODUCT, quantity: 1 });
    await assertSucceeds(place(BOB, { items: five, total: 125 }));
  });

  test("at least 1 and at most 5 items", async () => {
    await assertFails(place(BOB, { items: [], total: 0 }));
    const six = Array(6).fill({ ...PRODUCT, quantity: 1 });
    await assertFails(place(BOB, { items: six, total: 150 }));
  });

  test("the total must be the sum of price times quantity", async () => {
    await assertFails(place(BOB, { total: 1 }));
    await assertFails(place(BOB, { total: 49.99 }));
    await assertFails(place(BOB, { items: [PRODUCT, SERVICE], total: 50 }));
  });

  test("the price and title must match the real listing", async () => {
    await assertFails(place(BOB, { items: [{ ...PRODUCT, price: 1 }], total: 2 }));
    await assertFails(place(BOB, { items: [{ ...PRODUCT, title: "Free stuff" }] }));
    await assertFails(place(BOB, { items: [{ ...PRODUCT, price: -25 }], total: -50 }));
  });

  test("quantity must be a whole number from 1 to 10", async () => {
    await assertFails(place(BOB, { items: [{ ...PRODUCT, quantity: 0 }], total: 0 }));
    await assertFails(place(BOB, { items: [{ ...PRODUCT, quantity: 11 }], total: 275 }));
    await assertFails(place(BOB, { items: [{ ...PRODUCT, quantity: 1.5 }], total: 37.5 }));
  });

  test("items must be active products or services from the order's business", async () => {
    await assertFails(place(BOB, { items: [{ listing_id: "eventListing", title: "Chess Night", price: 0, quantity: 1 }], total: 0 }));
    await assertFails(place(BOB, { items: [{ listing_id: "hiddenListing", title: "Box Braids", price: 120, quantity: 1 }], total: 120 }));
    await assertFails(place(BOB, { items: [{ listing_id: "nope", title: "x", price: 1, quantity: 1 }], total: 1 }));
  });

  test("owner_id must be the business's owner, and not you", async () => {
    await assertFails(place(BOB, { owner_id: BOB.uid }));
    await assertFails(place(BOB, { owner_id: CLUB.uid }));
    await assertFails(place(ALICE, { buyer_id: ALICE.uid, owner_id: ALICE.uid }));
  });

  test("cannot order from a suspended business or one that doesn't exist", async () => {
    await assertFails(place(BOB, { business_id: "suspendedBiz" }));
    await assertFails(place(BOB, { business_id: "nope" }));
  });

  test("an order starts pending, unpaid, with the server time", async () => {
    await assertFails(place(BOB, { status: "paid" }));
    await assertFails(place(BOB, { status: "fulfilled" }));
    await assertFails(place(BOB, { payment_ref: "pi_123" }));
    await assertFails(place(BOB, { created_at: Timestamp.fromDate(new Date("2020-01-01")) }));
  });

  test("the buyer must be you, with no extra fields", async () => {
    await assertFails(place(BOB, { buyer_id: CLUB.uid }));
    await assertFails(place(BOB, { discount: 10 }));
    await assertFails(place(BOB, { items: [{ ...PRODUCT, note: "free" }] }));
  });

  test("unverified and non-GSU accounts cannot order", async () => {
    await assertFails(setDoc(doc(as(BOB, { email_verified: false }), "orders", "order1"), newOrder(BOB)));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(setDoc(doc(as(outsider), "orders", "order1"), newOrder(outsider)));
  });

  test("the buyer, the seller and admins can read an order; others cannot", async () => {
    await seedOrder();
    await assertSucceeds(getDoc(doc(as(BOB), "orders", "order1")));
    await assertSucceeds(getDoc(doc(as(ALICE), "orders", "order1")));
    await assertSucceeds(getDoc(doc(as(ADMIN), "orders", "order1")));
    await assertFails(getDoc(doc(as(CLUB), "orders", "order1")));
  });

  test("buyers and sellers can list their own orders, but not everyone's", async () => {
    await seedOrder();
    await assertSucceeds(getDocs(query(collection(as(BOB), "orders"), where("buyer_id", "==", BOB.uid))));
    await assertSucceeds(getDocs(query(collection(as(ALICE), "orders"), where("owner_id", "==", ALICE.uid))));
    await assertFails(getDocs(query(collection(as(CLUB), "orders"), where("buyer_id", "==", BOB.uid))));
    await assertFails(getDocs(collection(as(BOB), "orders")));
  });

  test("the buyer can cancel a pending order, but not mark it fulfilled", async () => {
    await seedOrder();
    await assertFails(updateDoc(doc(as(BOB), "orders", "order1"), orderChange(BOB, "fulfilled")));
    await assertFails(updateDoc(doc(as(BOB), "orders", "order1"), orderChange(BOB, "paid")));
    await assertSucceeds(updateDoc(doc(as(BOB), "orders", "order1"), orderChange(BOB, "cancelled")));
  });

  test("the seller can fulfil or cancel a pending order", async () => {
    await seedOrder();
    await assertSucceeds(updateDoc(doc(as(ALICE), "orders", "order1"), orderChange(ALICE, "fulfilled")));
    await seed("orders", "order2", newOrder(BOB));
    await assertSucceeds(updateDoc(doc(as(ALICE), "orders", "order2"), orderChange(ALICE, "cancelled")));
  });

  test("nobody else can change an order's status", async () => {
    await seedOrder();
    await assertFails(updateDoc(doc(as(CLUB), "orders", "order1"), orderChange(CLUB, "cancelled")));
    await assertFails(updateDoc(doc(as(ADMIN), "orders", "order1"), orderChange(ADMIN, "cancelled")));
  });

  test("only the status can change, never the items, total or people", async () => {
    await seedOrder();
    await assertFails(updateDoc(doc(as(ALICE), "orders", "order1"), orderChange(ALICE, "fulfilled", { total: 1 })));
    await assertFails(updateDoc(doc(as(BOB), "orders", "order1"), orderChange(BOB, "cancelled", { owner_id: BOB.uid })));
    await assertFails(updateDoc(doc(as(BOB), "orders", "order1"), { total: 1 }));
    await assertFails(updateDoc(doc(as(BOB), "orders", "order1"), { payment_ref: "pi_123" }));
  });

  test("a status change must record who made it and when", async () => {
    await seedOrder();
    await assertFails(updateDoc(doc(as(ALICE), "orders", "order1"), { status: "fulfilled" }));
    await assertFails(updateDoc(doc(as(ALICE), "orders", "order1"), { status: "fulfilled", updated_at: serverTimestamp(), updated_by: BOB.uid }));
    await assertFails(updateDoc(doc(as(ALICE), "orders", "order1"), { status: "fulfilled", updated_at: Timestamp.fromDate(new Date("2020-01-01")), updated_by: ALICE.uid }));
    await assertSucceeds(updateDoc(doc(as(ALICE), "orders", "order1"), orderChange(ALICE, "fulfilled")));
  });

  test("a finished order cannot be changed again", async () => {
    await seedOrder({ status: "fulfilled" });
    await assertFails(updateDoc(doc(as(ALICE), "orders", "order1"), orderChange(ALICE, "cancelled")));
    await assertFails(updateDoc(doc(as(BOB), "orders", "order1"), orderChange(BOB, "cancelled")));
    await seed("orders", "order2", newOrder(BOB, { status: "cancelled" }));
    await assertFails(updateDoc(doc(as(ALICE), "orders", "order2"), orderChange(ALICE, "fulfilled")));
  });

  test("orders are never deleted", async () => {
    await seedOrder();
    await assertFails(deleteDoc(doc(as(BOB), "orders", "order1")));
    await assertFails(deleteDoc(doc(as(ALICE), "orders", "order1")));
    await assertFails(deleteDoc(doc(as(ADMIN), "orders", "order1")));
  });
});

// ---------- photos ----------
describe("photos", () => {
  test("the owner of a listing can save up to 4 photos for it", async () => {
    for (let i = 0; i < 4; i++) {
      await assertSucceeds(setDoc(photoDoc(ALICE, `activeListing_${i}`), newPhoto(ALICE, { index: i })));
    }
    await assertSucceeds(setDoc(photoDoc(ALICE), newPhoto(ALICE, { data: JPEG + "AAAA" })));
  });

  test("nobody else can add photos to someone's listing", async () => {
    await assertFails(setDoc(photoDoc(BOB), newPhoto(BOB)));
    await assertFails(setDoc(photoDoc(BOB), newPhoto(ALICE)));
    await assertFails(setDoc(photoDoc(ADMIN), newPhoto(ADMIN)));
  });

  test("the listing must exist", async () => {
    await assertFails(setDoc(photoDoc(ALICE, "nope_0"), newPhoto(ALICE, { listing_id: "nope" })));
  });

  test("the index is 0 to 3 and must match the document ID", async () => {
    await assertFails(setDoc(photoDoc(ALICE, "activeListing_4"), newPhoto(ALICE, { index: 4 })));
    await assertFails(setDoc(photoDoc(ALICE, "activeListing_0"), newPhoto(ALICE, { index: 1 })));
    await assertFails(setDoc(photoDoc(ALICE, "random"), newPhoto(ALICE)));
    await assertFails(setDoc(photoDoc(ALICE, "activeListing_-1"), newPhoto(ALICE, { index: -1 })));
    await assertFails(setDoc(photoDoc(ALICE, "activeListing_0"), newPhoto(ALICE, { index: "0" })));
  });

  test("the photo must be a JPEG under the size limit", async () => {
    await assertFails(setDoc(photoDoc(ALICE), newPhoto(ALICE, { data: "https://example.com/a.jpg" })));
    await assertFails(setDoc(photoDoc(ALICE), newPhoto(ALICE, { data: "data:image/png;base64,iVBOR" })));
    await assertFails(setDoc(photoDoc(ALICE), newPhoto(ALICE, { data: "data:image/svg+xml;base64,PHN2Zz4=" })));
    await assertFails(setDoc(photoDoc(ALICE), newPhoto(ALICE, { data: JPEG + "A".repeat(140000) })));
    await assertFails(setDoc(photoDoc(ALICE), newPhoto(ALICE, { data: 5 })));
  });

  test("owner_id must be you, and no extra fields", async () => {
    await assertFails(setDoc(photoDoc(ALICE), newPhoto(ALICE, { owner_id: BOB.uid })));
    await assertFails(setDoc(photoDoc(ALICE), newPhoto(ALICE, { caption: "hi" })));
    await assertFails(setDoc(photoDoc(ALICE), { listing_id: "activeListing", owner_id: ALICE.uid, index: 0 }));
  });

  test("verified students can view photos; unverified and non-GSU accounts cannot", async () => {
    await seed("photos", "activeListing_0", newPhoto(ALICE));
    await assertSucceeds(getDoc(photoDoc(BOB)));
    await assertSucceeds(getDocs(query(collection(as(BOB), "photos"), where("listing_id", "==", "activeListing"))));
    await assertFails(getDoc(doc(as(BOB, { email_verified: false }), "photos", "activeListing_0")));
    const outsider = { uid: "eve", email: "eve@gmail.com" };
    await assertFails(getDoc(photoDoc(outsider)));
  });

  test("the owner or an admin can delete a photo; others cannot", async () => {
    await seed("photos", "activeListing_0", newPhoto(ALICE));
    await seed("photos", "activeListing_1", newPhoto(ALICE, { index: 1 }));
    await assertFails(deleteDoc(photoDoc(BOB)));
    await assertSucceeds(deleteDoc(photoDoc(ALICE)));
    await assertSucceeds(deleteDoc(photoDoc(ADMIN, "activeListing_1")));
  });

  test("photos can be saved and removed together in one batch", async () => {
    await seed("photos", "activeListing_2", newPhoto(ALICE, { index: 2 }));
    const db = as(ALICE);
    const batch = writeBatch(db);
    for (let i = 0; i < 2; i++) batch.set(doc(db, "photos", `activeListing_${i}`), newPhoto(ALICE, { index: i }));
    batch.delete(doc(db, "photos", "activeListing_2"));
    await assertSucceeds(batch.commit());
  });
});

// ---------- everything else ----------
describe("collections without rules yet", () => {
  test("are locked", async () => {
    await assertFails(setDoc(doc(as(BOB), "notifications", "n1"), { user_id: BOB.uid }));
    await assertFails(setDoc(doc(as(BOB), "users", BOB.uid, "activity", "a1"), { kind: "view" }));
  });
});
