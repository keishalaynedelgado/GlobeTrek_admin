// Payments (payments.html): payment records from the booking site. "Accept" takes a pending
// payment off its booking's balance (POST /api/admin/payments/accept, server/payments.js).
import { api, currentUser, goToLogin, showAdminBar } from "./api.js";
import { shortDate } from "./format.js";

const $ = (id) => document.getElementById(id);
const messageBox = $("payments-message");
const section = $("payments");
const rows = $("payment-rows");
const searchBox = $("p-search");
const flash = $("flash");
const dlg = $("accept-dialog");
const acceptBtn = $("accept-btn");
const acceptError = $("accept-error");

let payments = [];
let status = "pending";
let chosen = null; // the payment in the accept dialog
let busy = false;

/* ---------- helpers ---------- */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function cell(...parts) {
  const td = el("td");
  parts.filter((p) => p != null && p !== "").forEach((p, i) => {
    if (i) td.append(el("br"));
    td.append(p);
  });
  return td;
}

const usd = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const dateTime = (iso) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const tripOf = (b) => [b.city, b.countryName].filter(Boolean).join(", ");

function showMessage(title, text) {
  section.hidden = true;
  messageBox.hidden = false;
  messageBox.replaceChildren(el("h2", null, title), el("p", null, text));
}

let flashTimer = 0;
function say(text) {
  flash.textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (flash.textContent = ""), 10000);
}

/* ---------- table ---------- */
function balanceCell(b) {
  const parts = [el("small", null, `Total ${usd(b.totalCents)} · Paid ${usd(b.paidCents)}`)];
  parts.unshift(b.balanceCents > 0 ? el("strong", null, `${usd(b.balanceCents)} left`) : el("strong", "pay-done", "Fully paid"));
  if (b.pendingCents > 0) parts.push(el("small", null, `${usd(Math.max(0, b.balanceCents - b.pendingCents))} left after pending`));
  return cell(...parts);
}

function statusCell(p) {
  if (p.status === "accepted") {
    return cell(
      el("span", "pill pill--accepted", "Accepted"),
      el("small", null, p.acceptedBy ? `${dateTime(p.acceptedAt)} by ${p.acceptedBy}` : "Recorded before payment review")
    );
  }
  const btn = el("button", "btn-primary btn-small", "Accept");
  btn.type = "button";
  btn.addEventListener("click", () => openAccept(p));
  return cell(el("span", "pill pill--pending", "Pending"), btn);
}

function row(p) {
  const tr = el("tr");
  if (p.status === "pending") tr.className = "is-pending";
  tr.append(
    cell(dateTime(p.createdAt)),
    cell(el("strong", null, p.customer), el("small", null, `${p.email} · ID #${p.customerId}`)),
    cell(
      el("strong", null, p.booking.reference),
      el("small", null, `${tripOf(p.booking)} · departs ${shortDate(p.booking.start)} · ${plural(p.booking.travelers, "traveler")}`)
    ),
    cell(p.kindLabel, el("small", null, p.method)),
    cell(el("strong", null, usd(p.amountCents))),
    balanceCell(p.booking),
    statusCell(p)
  );
  return tr;
}

function render() {
  const words = searchBox.value.trim().toLowerCase();
  const shown = payments.filter(
    (p) =>
      (!status || p.status === status) &&
      (!words || `${p.customer} ${p.email} ${p.booking.reference} ${p.booking.city}`.toLowerCase().includes(words))
  );
  rows.replaceChildren(...shown.map(row));
  if (!shown.length) {
    const tr = el("tr");
    const td = el(
      "td",
      "table-empty",
      words ? "No payments match your search." : status === "pending" ? "No payments waiting for review." : "No payments yet."
    );
    td.colSpan = 7;
    tr.append(td);
    rows.append(tr);
  }
}

function renderCounts(counts) {
  document.querySelector('[data-stat="pending-cents"]').textContent = usd(counts.pending.cents);
  document.querySelector('[data-stat="pending-count"]').textContent = plural(counts.pending.count, "payment");
  document.querySelector('[data-stat="accepted-cents"]').textContent = usd(counts.accepted.cents);
  document.querySelector('[data-stat="accepted-count"]').textContent = plural(counts.accepted.count, "payment");
  document.querySelector('[data-count="pending"]').textContent = `(${counts.pending.count})`;
  document.querySelector('[data-count="accepted"]').textContent = `(${counts.accepted.count})`;
  document.querySelector('[data-count=""]').textContent = `(${counts.pending.count + counts.accepted.count})`;
}

/** Loads every payment record. Returns false (after showing why) when it can't. */
async function load() {
  const { res, body } = await api("GET", "/api/admin/payments");
  if (!res) return showMessage("Can't reach the server", body.error), false;
  if (res.status === 401) return goToLogin(), false;
  if (res.status === 403) return showMessage("Admins only", "Your account doesn't have admin access."), false;
  if (!res.ok) return showMessage("Something went wrong", body.error || "We couldn't load the payments."), false;
  payments = body.payments;
  renderCounts(body.counts);
  render();
  return true;
}

document.querySelectorAll("[data-status]").forEach((btn) =>
  btn.addEventListener("click", () => {
    status = btn.dataset.status;
    document.querySelectorAll("[data-status]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    render();
  })
);
searchBox.addEventListener("input", render);
$("refresh").addEventListener("click", load);

/* ---------- accept ---------- */
function openAccept(p) {
  chosen = p;
  const b = p.booking;
  const after = Math.max(0, b.balanceCents - p.amountCents);
  $("accept-heading").textContent = `${usd(p.amountCents)} from ${p.customer}`;
  $("accept-meta").textContent = `${p.kindLabel} · ${p.method} · paid ${dateTime(p.createdAt)}`;

  const summary = $("accept-summary");
  summary.replaceChildren();
  for (const [term, value] of [
    ["Booking", `${b.reference} · ${tripOf(b)}, departs ${shortDate(b.start)}`],
    ["Trip total", usd(b.totalCents)],
    ["Balance now", usd(b.balanceCents)],
    ["Balance after accepting", after ? usd(after) : `${usd(0)} (fully paid)`],
  ]) {
    const div = el("div");
    div.append(el("dt", null, term), el("dd", null, value));
    summary.append(div);
  }
  acceptBtn.textContent = `Accept ${usd(p.amountCents)}`;
  acceptError.textContent = "";
  dlg.showModal();
}

dlg.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) dlg.close();
});

acceptBtn.addEventListener("click", async () => {
  if (busy || !chosen) return;
  busy = true;
  acceptBtn.disabled = true;
  const { res, body } = await api("POST", "/api/admin/payments/accept", { id: chosen.id });
  busy = false;
  acceptBtn.disabled = false;

  if (res?.status === 401 || res?.status === 403) return goToLogin();
  if (!res?.ok) {
    acceptError.textContent = body.error || "Something went wrong. Please try again.";
    if (res?.status === 409) await load(); // e.g. another admin accepted it first
    return;
  }
  dlg.close();
  const b = body.booking;
  say(
    `Accepted ${usd(body.payment.amountCents)} for ${b.reference}. ` +
      (b.balanceCents ? `Balance is now ${usd(b.balanceCents)}.` : "The booking is now fully paid.") +
      " The customer has been notified."
  );
  await load();
});

/* ---------- start ---------- */
async function start() {
  const user = await currentUser();
  if (!user) return goToLogin();
  if (!user.isAdmin) return showMessage("Admins only", "Your account doesn't have admin access.");
  showAdminBar(user);
  if (!(await load())) return;
  messageBox.hidden = true;
  section.hidden = false;
}

start();
