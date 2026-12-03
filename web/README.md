# Panther City Market website (new build)

A from-scratch rebuild of the Panther City Market site. Plain HTML, CSS and JavaScript (no build step), on the
same Firebase project and Firestore as before (`optic-d2702`, `firestore.rules`, `firestore.indexes.json`).

## Run it on your computer

Use three terminals. In each one first run: `export PATH="/opt/homebrew/opt/node@22/bin:$PATH"`

1. `npx firebase emulators:start --project optic-d2702`
2. `node scripts/seed.mjs`  (run this every time the emulators start; it wipes and refills them)
3. `python3 -m http.server 5500 -d web`

Open http://localhost:5500 in Chrome. On the login page, tap a test account (password `bento123`).
Anything you do on localhost only touches the emulators, never the real project.

## What's in it

| Page | Route |
|---|---|
| Log in, sign up (GSU email only), verify email | `#/login` `#/signup` `#/verify` |
| Discover: search, category, type, seller, price, sort, "Picked for you" | `#/discover` |
| Events: upcoming and past | `#/events` |
| Listing: details, save, reviews, RSVP to events, report, admin remove | `#/listing/:id` |
| Business or club profile: follow, join a club, admin suspend | `#/business/:id` |
| Saved | `#/saved` |
| My shop: create business or club, add / edit / hide / delete listings and events, approve club members, fulfil orders | `#/shop` |
| Profile: change name, your events, clubs and follows, log out | `#/profile` |
| Cart and checkout (simulated: pay the seller in person), My orders | `#/cart` `#/orders` |
| Notifications (worked out from existing data, no stored copies) | `#/notifications` |
| Photos: up to 4 per listing and a profile photo, resized in the browser (see `js/photos.js`) | listing form, `#/profile` |
| Messages: inbox and chats with sellers and clubs, unread badge | `#/messages` `#/messages/:id` |
| Admin: review reports, remove listings | `#/admin/reports` |

## Folder map

- `index.html`, `css/app.css`: the page and all styles (light and dark mode follow the device)
- `js/fb.js`: Firebase setup (switches to the emulators on localhost)
- `js/data.js`: every Firestore read and write
- `js/auth.js`: sign up, log in, verification, the `users/{uid}` document
- `js/views/*.js`: one file per group of pages
- `js/components.js`, `js/ui.js`: cards, buttons, helpers. Text is escaped by default.

## Not built yet (needs new Firestore rules first)

Online payments.
