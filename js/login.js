// Log in (login.html?next=...). Uses the customer's booking-site account.
//   • next = the customer contract page → any customer can log in
//   • anything else (Contract Management) → the account must have admin access
//     (granted with `npm run admin -- <email>`)
import { api, currentUser, logout } from "./api.js";
import { showErrors, wireFieldErrors } from "./forms.js";

const form = document.getElementById("login-form");
const f = form.elements;
const formError = (msg) => (form.querySelector('[data-error="form"]').textContent = msg || "");

// Only go back to a page of this app (never an outside address).
const next = (() => {
  const n = new URLSearchParams(location.search).get("next") || "/";
  return n.startsWith("/") && !n.startsWith("//") ? n : "/";
})();
const forCustomer = next.startsWith("/contract.html");

if (forCustomer) {
  document.title = "Log In — Your Travel Contracts";
  document.getElementById("login-kicker").textContent = "Your travel contracts";
  document.getElementById("login-title").textContent = "Log in to see your contracts";
  document.getElementById("login-help").textContent = "Use the email and password of the GlobeTrek account you booked with.";
}

wireFieldErrors(form);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  formError("");
  const email = f.email.value.trim();
  const password = f.password.value;
  const errors = {};
  if (!email) errors.email = "Enter your email.";
  if (!password) errors.password = "Enter your password.";
  if (!showErrors(form, errors)) return;

  const btn = form.querySelector("button");
  btn.disabled = true;
  btn.textContent = "Logging in…";
  const { res, body } = await api("POST", "/api/login", { email, password });
  btn.disabled = false;
  btn.textContent = "Log In";

  if (!res?.ok) return formError(body.error || "Something went wrong. Please try again.");
  if (!forCustomer && !body.user?.isAdmin) {
    await logout();
    return formError("This account doesn't have admin access. Ask the agency to grant it, then try again.");
  }
  location.href = next;
});

// Already logged in (as an admin, for the dashboard)? Skip the form.
currentUser().then((user) => {
  if (user && (forCustomer || user.isAdmin)) location.replace(next);
});
