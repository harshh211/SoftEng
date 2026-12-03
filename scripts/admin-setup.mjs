// One-time setup for the REAL project (optic-d2702), run from your computer.
// Usage: node scripts/admin-setup.mjs <path-to-service-account-key.json> <your-email>
// It (1) marks your account verified, (2) makes it admin, (3) adds the 8 categories.
// NEVER commit the key file. Delete it from Downloads when done.
import { readFileSync } from "node:fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const [keyPath, email] = process.argv.slice(2);
if (!keyPath || !email) {
  console.error("Usage: node scripts/admin-setup.mjs <key.json> <email>");
  process.exit(1);
}
initializeApp({ credential: cert(JSON.parse(readFileSync(keyPath, "utf8"))) });
const auth = getAuth();
const db = getFirestore();

const user = await auth.getUserByEmail(email);
await auth.updateUser(user.uid, { emailVerified: true });
console.log("  marked", email, "as verified");

const ref = db.doc(`users/${user.uid}`);
const snap = await ref.get();
if (snap.exists) {
  await ref.update({ role: "admin", is_verified: true });
} else {
  await ref.set({
    name: user.displayName || email.split("@")[0], gsu_email: email.toLowerCase(), role: "admin",
    is_verified: true, profile_photo_url: null, created_at: FieldValue.serverTimestamp(),
  });
}
console.log("  made", email, "an admin");

const categories = [
  ["beauty", "Beauty", "Hair, nails, makeup and skincare"],
  ["food", "Food", "Baked goods, meals and snacks"],
  ["photography", "Photography", "Photo shoots, headshots and editing"],
  ["art", "Art", "Prints, commissions and handmade art"],
  ["tutoring", "Tutoring", "Help with classes and exams"],
  ["tech-repair", "Tech Repair", "Phone, laptop and gadget fixes"],
  ["fashion", "Fashion", "Clothing, accessories and handmade goods"],
  ["clubs-social", "Clubs & Social", "Student clubs and social events"],
];
for (const [id, name, description] of categories) {
  await db.doc(`categories/${id}`).set({ name, description });
}
console.log("  wrote", categories.length, "categories\nDone. Log in at https://optic-d2702.web.app");
