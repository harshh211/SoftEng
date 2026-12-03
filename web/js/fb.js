// Firebase setup for the new Panther City Market site. Same project and Firestore as before.
// Safe to commit: access is controlled by firestore.rules.
// The SDK version matches the rest of the project (12.0.0).
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js";
import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";
import { getFirestore, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyABDg3Fv4X1kweBJNFz4rmxP0wK6lo58EQ",
  authDomain: "optic-d2702.firebaseapp.com",
  projectId: "optic-d2702",
  storageBucket: "optic-d2702.firebasestorage.app",
  messagingSenderId: "529865163749",
  appId: "1:529865163749:web:a242512d6fe8c24432650c",
  measurementId: "G-JSB3HTXYE5",
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// Opened from this computer? Talk to the local emulators, never the real project.
export const IS_LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
if (IS_LOCAL) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

// Only GSU addresses can sign up (matches firestore.rules).
export const GSU_EMAIL = /^[^\s@]+@(student\.)?gsu\.edu$/i;

export * from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";
export * from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";
