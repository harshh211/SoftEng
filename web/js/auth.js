// Sign-in logic: sign up, log in, email verification, and the users/{uid} profile document.
import {
  auth, db, IS_LOCAL, GSU_EMAIL, doc, getDoc, setDoc, updateDoc, serverTimestamp,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification,
  sendPasswordResetEmail, signOut, updateProfile,
} from "./fb.js";
import { session, loadFavorites } from "./data.js";

let pendingName = "";          // name typed on the sign-up form, used when the profile is created
const inFlight = new Map();    // uid -> promise, so the profile is created only once

export async function signUp({ name, email, password }) {
  if (!GSU_EMAIL.test(email)) {
    const err = new Error("Use your GSU email, like you@student.gsu.edu.");
    err.code = "bento/not-gsu";
    throw err;
  }
  pendingName = name;
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  try { await updateProfile(cred.user, { displayName: name }); } catch { /* not important */ }
  try { await sendEmailVerification(cred.user); } catch { /* the user can press "send again" */ }
  return cred.user;
}

export function logIn(email, password) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export function logOut() {
  session.favorites = new Set();
  return signOut(auth);
}

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerification() {
  await sendEmailVerification(auth.currentUser);
}

// "I verified my email" button: refresh the user and the token, then mark the profile verified.
export async function checkVerified() {
  const user = auth.currentUser;
  if (!user) return false;
  await user.reload();
  if (!user.emailVerified) return false;
  await user.getIdToken(true);
  await syncVerified(user);
  await loadFavorites(user.uid).catch(() => {});
  return true;
}

// Local emulator only: marks the account verified without opening an email.
export async function verifyInEmulator() {
  if (!IS_LOCAL) throw new Error("Only available on your own computer.");
  const res = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:update?key=fake-key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ localId: auth.currentUser.uid, emailVerified: true }),
  });
  if (!res.ok) throw new Error("The emulator did not accept that.");
  return checkVerified();
}

async function syncVerified(user) {
  if (session.profile && session.profile.is_verified === false) {
    await updateDoc(doc(db, "users", user.uid), { is_verified: true });
    session.profile.is_verified = true;
  }
}

// Loads (or creates) the users/{uid} document for a signed-in user.
export function ensureProfile(user) {
  if (!inFlight.has(user.uid)) {
    inFlight.set(user.uid, load(user).finally(() => inFlight.delete(user.uid)));
  }
  return inFlight.get(user.uid);
}

async function load(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    session.profile = { id: user.uid, ...snap.data() };
    if (user.emailVerified) await syncVerified(user).catch(() => {});
    return session.profile;
  }
  const email = (user.email || "").toLowerCase();
  const data = {
    name: user.displayName || pendingName || email.split("@")[0],
    gsu_email: email,
    role: "student",
    is_verified: false,
    profile_photo_url: null,
    created_at: serverTimestamp(),
  };
  await setDoc(ref, data);
  session.profile = { id: user.uid, ...data, created_at: new Date() };
  return session.profile;
}
