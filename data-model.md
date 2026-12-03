# Panther City Market data model (Firestore)

Firestore collections for Panther City Market, based on the ERD (`docs/BentoERD.pdf`, editable source `docs/BentoERD.drawio`) plus the collections
needed by requirements and use cases the ERD doesn't cover.

✅ security rules written · ⬜ no rules yet. A collection without rules is locked: nobody can
read or write it until its rules are added to `firestore.rules`.

## Conventions

- **One collection per entity.** A foreign key is stored as the other document's ID string
  (e.g. `owner_id: "<uid>"`).
- **Field names use `snake_case`,** matching the ERD.
- **Timestamps** are set with `serverTimestamp()` in the app. The rules check that
  `created_at` / `updated_at` equal the server time, so they can't be faked.
- **Some fields are copied onto other documents on purpose** (e.g. `owner_id` and
  `business_type` on a listing). Firestore can't join collections, so copying them lets one
  query handle each filter and lets the rules check ownership without extra reads.
- **Join documents use predictable IDs** (e.g. favorites are `{user_id}_{listing_id}`). That makes
  duplicates impossible and lets the app check "is this saved?" with one read.

## Overview

```mermaid
erDiagram
  USER ||--o{ BUSINESS : owns
  CATEGORY ||--o{ BUSINESS : categorizes
  CATEGORY ||--o{ LISTING : categorizes
  BUSINESS ||--o{ LISTING : offers
  USER ||--o{ REVIEW : writes
  LISTING ||--o{ REVIEW : receives
  USER ||--o{ FAVORITE : saves
  LISTING ||--o{ FAVORITE : "saved in"
  USER ||--o{ REPORT : files
  LISTING ||--o{ REPORT : "flagged in"
  USER ||--o{ RSVP : makes
  LISTING ||--o{ RSVP : "event has"
  USER ||--o{ MEMBERSHIP : requests
  BUSINESS ||--o{ MEMBERSHIP : "organization has"
  USER ||--o{ FOLLOW : follows
  BUSINESS ||--o{ FOLLOW : "followed by"
  CONVERSATION ||--o{ MESSAGE : contains
  USER ||--o{ CART_ITEM : "has in cart"
  USER ||--o{ ORDER : places
  BUSINESS ||--o{ ORDER : fulfills
```

## Changes from the ERD

| # | Change | Why |
|---|---|---|
| 1 | `USER.role` values are now `student`, `owner`, `organization`, `admin` | FR-1.4 lists four roles; the ERD had three |
| 2 | `BUSINESS` gets a `type` field: `business` or `organization` | Clubs and businesses share one collection; FR-2.1, FR-4.2 |
| 3 | `REVIEW` points at `listing_id` (and keeps `business_id` as a copy) | FR-5.1 says reviews are for a listing |
| 4 | `LISTING_PHOTO` becomes a `photos` array on `LISTING` | Loads in one read (NFR-4.2); array order replaces `sort_order` |
| 5 | Events are listings with `type: "event"` plus `event_start` / `event_end` | FR-7 reuses search, favorites, reviews and reports |
| 6 | `LISTING` gets `owner_id`, `category_id`, `business_type`, `title_lower`, `keywords`, `location`, `updated_at` | Filters (FR-4.2), keyword search (FR-4.1), owner-only rules (NFR-6.3) |
| 7 | `LISTING.status` adds `removed` | Lets an admin take a listing down without deleting the evidence (FR-8.4) |
| 8 | `REPORT.reason` is a fixed list | FR-8.2 requires choosing a reason |
| 9 | New: RSVP, MEMBERSHIP, FOLLOW, CONVERSATION/MESSAGE, NOTIFICATION, CART_ITEM, ORDER, ACTIVITY | Use cases and FR-7.3, 9, 10, 11, 12 |

---

## Core collections

### `users/{user_id}` ✅

Document ID = Firebase Auth `uid`. Created at sign-up by `public/js/auth.js`.

| Field | Type | Notes |
|---|---|---|
| `name` | string | |
| `gsu_email` | string | Lowercase; must match the signed-in email |
| `role` | string | `student` · `owner` · `organization` · `admin` |
| `is_verified` | bool | Copied from Firebase email verification |
| `profile_photo_url` | string \| null | A small square JPEG as a data URL (≤ 30,000 characters), resized in the browser |
| `notifications_seen_at` | timestamp | Added the first time you open Notifications |
| `created_at` | timestamp | |

Rules: everyone starts as `student`. A user can switch themselves between `student`, `owner`
and `organization`, which the app does when they create a business or club. Only an admin can
grant or remove `admin`. Ownership of a business is checked with `owner_id`, never with the role.

### `categories/{category_id}` ✅

| Field | Type | Notes |
|---|---|---|
| `name` | string | e.g. "Beauty", "Photography", "Food", "Art" (FR-2.4) |
| `description` | string | |

Use readable IDs (`beauty`, `photography`, `food`, `art`, `tutoring`, `clubs-social`, ...) so they're
easy to filter on. Only admins can write categories. Seed them by hand in the Firestore console.

### `businesses/{business_id}` ✅

One collection for business **and** organization profiles (FR-2).

| Field | Type | Required | Notes |
|---|---|---|---|
| `owner_id` | string | ✔ | USER id. Can't be changed |
| `type` | string | ✔ | `business` or `organization` |
| `category_id` | string | ✔ | Must be an existing category |
| `name` | string | ✔ | 1–80 characters |
| `name_lower` | string | | `name.toLowerCase()`, for search |
| `description` | string | | ≤ 2000 characters |
| `location` | string | | ≤ 200, e.g. "Student Center East" |
| `contact_info` | string | | ≤ 200 |
| `logo_url` | string \| null | | FR-2.3. Storage path `users/{uid}/businesses/{business_id}/...` |
| `status` | string | ✔ | `active` · `suspended`. Created as `active`; only an admin can change it |
| `created_at` | timestamp | ✔ | |
| `updated_at` | timestamp | | |

Who can do what:

| Action | Who |
|---|---|
| See an `active` profile | Any verified student |
| See a `suspended` profile | The owner and admins |
| Create | Any verified student, with `owner_id` set to themselves |
| Edit | The owner; `owner_id`, `status` and `created_at` can't change |
| Suspend or reactivate | Admin |
| Delete | The owner or an admin |

### `listings/{listing_id}` ✅

Products, services and events (FR-3, FR-7).

| Field | Type | Required | Notes |
|---|---|---|---|
| `business_id` | string | ✔ | Must be an **active** business you own. Can't be changed |
| `owner_id` | string | ✔ | Copy of the business owner. Can't be changed |
| `business_type` | string | ✔ | Copy of `businesses.type`, for the type filter (FR-4.2) |
| `category_id` | string | ✔ | Must exist (FR-4.2) |
| `type` | string | ✔ | `product` · `service` · `event`. Only organizations can post events (FR-7.1) |
| `title` | string | ✔ | 1–100 characters |
| `title_lower` | string | ✔ | Must equal `title` in lowercase |
| `keywords` | string[] | | ≤ 30 lowercase words, for keyword search (FR-4.1), see below |
| `description` | string | | ≤ 4000 |
| `price` | number | ✔ | 0–100000. Use 0 for free events |
| `availability` | string | | ≤ 500, e.g. "Weekdays after 3pm" (FR-3.3) |
| `location` | string | | ≤ 200 |
| `photos` | string[] | | ≤ 10. Holds one small cover copy (data URL ≤ 30,000 characters) for the browse cards, or an older https link. The full photos are in the `photos` collection (FR-3.2, NFR-1.2) |
| `event_start` | timestamp | events only | Required when `type == "event"` (FR-7.2) |
| `event_end` | timestamp \| null | | Must be after `event_start` |
| `status` | string | ✔ | `active` · `hidden` · `removed` |
| `created_at` | timestamp | ✔ | |
| `updated_at` | timestamp | ✔ | Set on every write |
| `rating_sum` | number | | **Later.** Sum of review ratings, see Reviews |
| `rating_count` | number | | **Later.** Number of reviews |
| `rsvp_count` | number | | **Later.** Number of RSVPs on an event |

Who can do what:

| Action | Who |
|---|---|
| See an `active` listing | Any verified student |
| See a `hidden` or `removed` listing | The owner and admins |
| Create | The owner of an active business. `status` must be `active` or `hidden` |
| Edit | The owner, unless an admin removed it. The owner can switch between `active` and `hidden` (FR-3.4) |
| Remove for a policy violation | Admin, by setting `status: "removed"`; admins can only change `status` and `updated_at` (FR-8.4) |
| Delete | The owner or an admin |

**Queries:** security rules check each query, but they don't filter the results. A browse query must include `where("status", "==", "active")`.
Without it, the query is refused because it *could* return hidden listings. An owner's
"my listings" page queries `where("owner_id", "==", uid)`.

**Keyword search (FR-4.1).** Firestore has no full-text search. Store `keywords` and query with
`where("keywords", "array-contains", word)`:

```js
// Unique lowercase words from the title and category, max 30.
export function makeKeywords(title, categoryName = "") {
  const words = `${title} ${categoryName}`.toLowerCase().match(/[a-z0-9]+/g) || [];
  return [...new Set(words)].filter((w) => w.length > 1).slice(0, 30);
}
```

This matches whole words only: "braids" finds "Box braids", "brai" doesn't.

**Uploading photos.** Create the listing first so it has an ID, then save the photos (see `photos/{photo_id}` below).

### `reviews/{review_id}` ✅

Doc ID `{user_id}_{listing_id}`, so each user gets one review per listing (FR-5).

| Field | Type | Notes |
|---|---|---|
| `user_id` | string | Author |
| `listing_id` | string | |
| `business_id` | string | Copy, for the business owner's "view reviews" page |
| `rating` | int | 1–5 |
| `comment` | string | Optional, ≤ 2000 |
| `created_at` | timestamp | Set on create, can't change |
| `updated_at` | timestamp | Only on an edit |

Who can do what:

| Action | Who |
|---|---|
| Read | Any verified student |
| Create | A verified student, with `user_id` set to themselves and the ID `{user_id}_{listing_id}`. The listing must be `active`, and its owner can't review it. `business_id` must match the listing's business |
| Edit | The author, only `rating`, `comment` and `updated_at` |
| Delete | The author or an admin |

**Later:** average rating (FR-5.2). Store `rating_sum` and `rating_count` on the listing and update
them in a transaction whenever a review is added. The page shows `rating_sum / rating_count`.

### `favorites/{favorite_id}` ✅

Doc ID `{user_id}_{listing_id}` (FR-6). Fields: `user_id`, `listing_id`, `created_at`.
To list a user's favorites, query `where("user_id", "==", uid)`.

Rules: a verified student can save an existing listing as themselves, and can read and remove only
their own favorites. A favorite can't be edited, only removed.

### `reports/{report_id}` ✅

| Field | Type | Notes |
|---|---|---|
| `reporter_id` | string | |
| `listing_id` | string | |
| `reason` | string | `fake` · `scam` · `inappropriate` · `prohibited_item` · `spam` · `other` (FR-8.2) |
| `details` | string | Required when `reason == "other"` |
| `status` | string | `open` · `resolved` |
| `reviewed_by` | string \| null | Admin's user ID |
| `resolution` | string \| null | `removed` · `dismissed` |
| `created_at` | timestamp | |

Doc ID is `{reporter_id}_{listing_id}`: one report per person per listing. You can't report your
own listing. Only the reporter and admins can read a report. An admin closes it by setting
`status: "resolved"`, `reviewed_by` and `resolution`; a closed report can't be reopened.

---

## New collections (not in the ERD yet)

### `rsvps/{rsvp_id}` ✅

Doc ID `{listing_id}_{user_id}` (FR-7.3). Fields: `listing_id`, `user_id`, `created_at`.
Only active events can be RSVP'd to. Any verified student can read RSVPs, so the event page
counts them with a `where("listing_id", "==", id)` query instead of keeping an `rsvp_count`.

### `memberships/{membership_id}` ✅

Doc ID `{business_id}_{user_id}`. Covers "Request club membership" and "Review and approve club
membership requests" (FR-10).

| Field | Type | Notes |
|---|---|---|
| `business_id` | string | Must have `type == "organization"` |
| `owner_id` | string | Copy of the organization's owner, so the owner can query `where("owner_id", "==", uid)` |
| `user_id` | string | |
| `status` | string | `pending` · `approved` · `rejected` |
| `requested_at` | timestamp | |
| `decided_at` | timestamp \| null | |

A user creates a `pending` request. Only the organization's owner can approve or reject it.
"Organizations I've joined" (FR-10.2) queries `user_id == uid` and `status == "approved"`.

### `follows/{follow_id}` ✅

Doc ID `{user_id}_{business_id}`. Covers "Connect with / follow profiles". Fields: `user_id`,
`business_id`, `created_at`.

### `conversations/{conversation_id}` and `conversations/{id}/messages/{message_id}` ✅

Covers chat and FR-9. One chat per student per business.

`conversations`: doc ID `{business_id}_{starter_id}`. `participant_ids` is `[starter, business owner]`
(always two), `business_id`, `listing_id` (the listing it started from, or null; must belong to the
same business), `last_message` (preview, 1 to 200 characters), `last_message_at` (server time),
`unread_by` (string[], who has something new).

`messages`: `sender_id`, `text` (1 to 2000 characters), `created_at` (server time).

Only the two participants can read or write, admins included. The chat is created together with its
first message in one batch, and every later message is written in the same batch that updates the
conversation's `last_message`, `last_message_at` and `unread_by` (the rules check this with
`getAfter`). A participant marks a chat read by removing themselves from `unread_by`. Chats and
messages are never edited or deleted. The unread badge (FR-9.2) counts chats whose `unread_by`
contains you. Queries use `participant_ids array-contains uid` with no `orderBy` (sorted in the app),
so no new index is needed.

### Notifications ✅ (no collection)

FR-9.2. There is no `notifications` collection. With no Cloud Functions, any stored notification would
have to be written by the sender's browser, which would let anyone spam anyone. Instead the app works
the list out from data that already exists and is already protected by the rules:

| Notification | Comes from | Time |
|---|---|---|
| New order (seller) | `orders` where `owner_id` is you and status is `pending` | `created_at` |
| Order fulfilled or cancelled (buyer), or cancelled by the buyer (seller) | `orders` with `updated_by` not you | `updated_at` |
| Someone wants to join your club | `memberships` where `owner_id` is you and status is `pending` | `requested_at` |
| Your join request was approved or declined | your `memberships` with `decided_at` | `decided_at` |
| New follower | `follows` for your businesses | `created_at` |
| Someone is going to your event | `rsvps` for your active events | `created_at` |
| Reports to review (admins) | open `reports` | newest `created_at` |

The last 30 days are shown. `users/{uid}.notifications_seen_at` (a timestamp on your own profile)
remembers when you last opened the page; anything newer is "new" and counts in the bell badge.
Messages keep their own badge. The list reloads every 2 minutes and when the page opens.

### `users/{user_id}/cart/{listing_id}` ✅

FR-12.1. Stored under the user, doc ID is the listing ID. Fields: `listing_id`, `business_id`
(must match the listing), `quantity` (whole number 1 to 10), `added_at` (server time). Only the
owner of the cart can read or write it. You can add an active product or service that isn't yours,
not an event. The price is never stored here: it is read from the listing at checkout.

### `orders/{order_id}` ✅

FR-12.2.

| Field | Type | Notes |
|---|---|---|
| `buyer_id` | string | |
| `business_id` | string | |
| `owner_id` | string | Copy of the business owner, so the seller can query their orders |
| `items` | array of maps (1 to 5) | `{listing_id, title, price, quantity}`, copied from the real listing at checkout |
| `total` | number | Must equal the sum of price times quantity |
| `status` | string | `pending` · `paid` · `fulfilled` · `cancelled`. Starts `pending`. `paid` is kept for real online payments later |
| `payment_ref` | string \| null | Stripe payment ID later; `null` while checkout is simulated |
| `created_at` | timestamp | Server time |
| `updated_at`, `updated_by` | timestamp, string | Added when the status changes: server time and who changed it |

There is no Cloud Function. The security rules do the job: they read every item's listing and check
that the price, title and business match, that the listing is an active product or service, and that
`total` is the sum, so a buyer can't set their own price. One order covers one business and up to
5 items (the app sends bigger carts as several orders). Checkout is simulated: nothing is charged and
the buyer pays the seller in person. The buyer can cancel while the order is `pending`; the seller can
mark it `fulfilled` or `cancelled`. Only `status` can change, and a finished order can't change
again. Orders are never deleted. The buyer, the seller and admins can read an order; queries
filter on `buyer_id` or `owner_id`.

### `users/{user_id}/activity/{activity_id}` ⬜

For recommendations (FR-11). Fields: `kind` (`view` · `favorite` · `rsvp` · `search`),
`listing_id`, `category_id`, `created_at`. A simple first version: recommend active listings in
the user's three most common categories that they haven't favorited.

---

## Indexes

`firestore.indexes.json` has composite indexes for these queries:

| Query | Used for |
|---|---|
| `status == active`, `category_id ==`, newest first | Browse by category |
| `status == active`, `business_type ==`, newest first | Business / organization filter |
| `status == active`, `type ==`, newest first | Events, products or services |
| `status == active`, `keywords array-contains`, newest first | Keyword search |
| `status == active`, `price` range | Price filter |
| `owner_id ==`, newest first | "My listings" |
| `status == active`, `business_id ==`, newest first | A business's public profile page |
| `listing_id ==` (reviews), newest first | A listing's reviews |
| `user_id ==` (favorites), newest first | A user's favorites |

If a query fails with "The query requires an index", the error message includes a link that
creates the index. Click it, then copy the new index into `firestore.indexes.json` so it's in Git.

## Photos

Firebase Storage needs the Blaze (pay-as-you-go) plan, so Panther City Market does not use it. Photos are resized in the
browser (`web/js/photos.js`) and kept as small JPEG text instead, which stays on the free plan.

### `photos/{photo_id}` ✅

Doc ID `{listing_id}_{0..3}`. Up to 4 per listing; number 0 is the cover.

| Field | Type | Notes |
|---|---|---|
| `listing_id` | string | The listing must exist |
| `owner_id` | string | Must be you, and you must own the listing |
| `index` | int | 0 to 3, must match the doc ID |
| `data` | string | `data:image/jpeg;base64,...`, at most 140,000 characters (about 100 KB; the app resizes to 900 px) |

Any verified student can read them (the detail page queries `listing_id ==`). Only the listing's owner can
create or change them, and the owner or an admin can delete them. The app deletes a listing's photos when
the listing is deleted. The browse cards use the small copy in `listing.photos[0]` (320 px, under 30,000
characters) so Discover stays fast. Profile photos live on the profile itself (`profile_photo_url`, 160 px square).

If the app grows, move to Firebase Storage on the Blaze plan: the photo fields would hold download URLs instead.
