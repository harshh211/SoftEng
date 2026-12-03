// Log in, sign up and "verify your email" screens.
import { html, $, setBusy, friendlyError, toast, icon } from "../ui.js";
import { IS_LOCAL, GSU_EMAIL, auth } from "../fb.js";
import { logIn, signUp, resetPassword, resendVerification, checkVerified, verifyInEmulator, logOut } from "../auth.js";
import { navigate } from "../router.js";

const brand = html`<a class="brand brand--lg" href="#/login" aria-label="Panther City Market">
  <span class="mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="brand__name">Panther City Market</span></a>`;

const TEST_ACCOUNTS = [
  ["Dana", "student", "dana@student.gsu.edu"],
  ["Alice", "owner", "alice@student.gsu.edu"],
  ["Chloe", "club", "chloe@student.gsu.edu"],
  ["Admin", "admin", "admin@student.gsu.edu"],
];

function showError(root, message) {
  const box = $("[data-error]", root);
  box.textContent = message;
  box.hidden = !message;
}

export async function loginView() {
  return {
    title: "Log in",
    bare: true,
    html: html`
      <main class="auth" id="main">
        <div class="auth__card">
          ${brand}
          <h1>Welcome back</h1>
          <p class="muted">Log in with your GSU email.</p>
          <form class="form" novalidate>
            <div class="field"><label for="email">GSU email</label>
              <input id="email" name="email" type="email" autocomplete="email" placeholder="you@student.gsu.edu" required></div>
            <div class="field"><label for="password">Password</label>
              <input id="password" name="password" type="password" autocomplete="current-password" required></div>
            <p class="form__error" data-error role="alert" hidden></p>
            <button class="btn btn--primary btn--block" type="submit">Log in</button>
            <button class="btn btn--quiet btn--block" type="button" data-forgot>Forgot password?</button>
          </form>
          <p class="auth__switch">New to Panther City Market? <a href="#/signup">Create an account</a></p>
          ${IS_LOCAL ? html`
            <div class="devbox">
              <p class="small"><strong>Test accounts</strong> (local emulator only). Password: bento123</p>
              <div class="devbox__row">${TEST_ACCOUNTS.map(([n, r, e]) =>
                html`<button type="button" class="chip chip--btn" data-test="${e}">${n} <span class="muted">${r}</span></button>`)}</div>
            </div>` : ""}
        </div>
      </main>`,
    mount(root) {
      const form = $("form", root);
      const submit = async (email, password) => {
        const btn = $("button[type=submit]", form);
        showError(root, "");
        if (!email || !password) return showError(root, "Enter your email and password.");
        setBusy(btn, true, "Logging in…");
        try {
          await logIn(email, password);
          // app.js reacts to the new session and shows the right page.
        } catch (err) {
          showError(root, friendlyError(err));
          setBusy(btn, false);
        }
      };
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        submit(form.email.value, form.password.value);
      });
      $("[data-forgot]", root).addEventListener("click", async () => {
        const email = form.email.value.trim();
        if (!GSU_EMAIL.test(email)) return showError(root, "Type your GSU email above first.");
        try {
          await resetPassword(email);
          toast("Password reset email sent. Check your inbox.");
        } catch (err) { showError(root, friendlyError(err)); }
      });
      root.querySelectorAll("[data-test]").forEach((b) => b.addEventListener("click", () => {
        form.email.value = b.dataset.test;
        form.password.value = "bento123";
        submit(b.dataset.test, "bento123");
      }));
    },
  };
}

export async function signupView() {
  return {
    title: "Create account",
    bare: true,
    html: html`
      <main class="auth" id="main">
        <div class="auth__card">
          ${brand}
          <h1>Join Panther City Market</h1>
          <p class="muted">Only GSU students can sign up. We'll email you a link to confirm.</p>
          <form class="form" novalidate>
            <div class="field"><label for="name">Your name</label>
              <input id="name" name="name" autocomplete="name" maxlength="60" required></div>
            <div class="field"><label for="email">GSU email</label>
              <input id="email" name="email" type="email" autocomplete="email" placeholder="you@student.gsu.edu" required></div>
            <div class="field"><label for="password">Password</label>
              <input id="password" name="password" type="password" autocomplete="new-password" minlength="8" required>
              <small class="muted">At least 8 characters.</small></div>
            <p class="form__error" data-error role="alert" hidden></p>
            <button class="btn btn--primary btn--block" type="submit">Create account</button>
          </form>
          <p class="auth__switch">Already have an account? <a href="#/login">Log in</a></p>
        </div>
      </main>`,
    mount(root) {
      const form = $("form", root);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = form.name.value.trim();
        const email = form.email.value.trim();
        const password = form.password.value;
        showError(root, "");
        if (name.length < 2) return showError(root, "Please enter your name.");
        if (!GSU_EMAIL.test(email)) return showError(root, "Use your GSU email, like you@student.gsu.edu.");
        if (password.length < 8) return showError(root, "Pick a password with at least 8 characters.");
        const btn = $("button[type=submit]", form);
        setBusy(btn, true, "Creating account…");
        try {
          await signUp({ name, email, password });
        } catch (err) {
          showError(root, err.code === "bento/not-gsu" ? err.message : friendlyError(err));
          setBusy(btn, false);
        }
      });
    },
  };
}

export async function verifyView() {
  const email = auth.currentUser?.email || "your GSU email";
  return {
    title: "Verify your email",
    bare: true,
    html: html`
      <main class="auth" id="main">
        <div class="auth__card auth__card--center">
          ${brand}
          <div class="bigicon">${icon("mail", 34)}</div>
          <h1>Check your email</h1>
          <p>We sent a link to <strong>${email}</strong>. Open it, then come back and tap the button below.</p>
          <p class="form__error" data-error role="alert" hidden></p>
          <button class="btn btn--primary btn--block" type="button" data-check>I've verified my email</button>
          <button class="btn btn--quiet btn--block" type="button" data-resend>Send the email again</button>
          <button class="btn btn--quiet btn--block" type="button" data-out>Use a different account</button>
          ${IS_LOCAL ? html`
            <div class="devbox"><p class="small"><strong>Local emulator only</strong></p>
              <button class="btn btn--small" type="button" data-emu>Verify instantly</button></div>` : ""}
        </div>
      </main>`,
    mount(root) {
      const done = () => navigate("/discover");
      const checkBtn = $("[data-check]", root);
      checkBtn.addEventListener("click", async () => {
        showError(root, "");
        setBusy(checkBtn, true, "Checking…");
        try {
          if (await checkVerified()) return done();
          showError(root, "Not verified yet. Open the link in the email first.");
        } catch (err) { showError(root, friendlyError(err)); }
        setBusy(checkBtn, false);
      });
      $("[data-resend]", root).addEventListener("click", async () => {
        try { await resendVerification(); toast("Email sent again."); }
        catch (err) { showError(root, friendlyError(err)); }
      });
      $("[data-out]", root).addEventListener("click", () => logOut());
      const emu = $("[data-emu]", root);
      if (emu) emu.addEventListener("click", async () => {
        try { if (await verifyInEmulator()) done(); } catch (err) { showError(root, err.message); }
      });
    },
  };
}
