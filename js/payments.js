// Payments (payments.html): payment records from the booking site. "Accept" takes a pending
// payment off its booking's balance (POST /api/admin/payments/accept); "Reject" sends the
// customer a message and lets them pay again (POST /api/admin/payments/reject). See server/payments.js.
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
const rejectDlg = $("reject-dialog");
const rejectForm = $("reject-form");
const rejectNote = $("reject-note");
const rejectBtn = $("reject-btn");
const rejectError = $("reject-error");
const passportDlg = $("passport-dialog");

// Common reasons. Picking one fills in the message, which can still be edited.
const REASONS = [
  {
    id: "not-received",
    label: "Payment not received",
    text: "We haven't received this payment in our account yet. Please check with your bank or payment provider that it went through, then try paying again.",
  },
  {
    id: "declined",
    label: "Declined or reversed",
    text: "Your bank or payment provider declined or reversed this payment. Please try again, or use a different card or payment method.",
  },
  {
    id: "wrong-amount",
    label: "Amount doesn't match",
    text: "The amount we received doesn't match what's due on your booking. Please pay again using the exact amount shown.",
  },
  {
    id: "unmatched",
    label: "Couldn't match it to the booking",
    text: "We couldn't match this payment to your booking. Please pay again, or send us your payment receipt so we can look into it.",
  },
  { id: "custom", label: "Write your own", text: "" },
];
const MAX_NOTE = 500;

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
const photoUrl = (ref) => `/api/admin/passport-photo?ref=${encodeURIComponent(ref)}`;
/** Age on a day, from a "YYYY-MM-DD" birth date. */
function ageOn(birth, day = new Date().toISOString().slice(0, 10)) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth || "")) return null;
  let age = Number(day.slice(0, 4)) - Number(birth.slice(0, 4));
  if (day.slice(5) < birth.slice(5)) age--;
  return age;
}

/* ---------- passport ---------- */
/** "Valid until Mar 3, 2031" in green, or why it doesn't last long enough in red. */
function expiryLine(pp) {
  const span = el("span", pp.validLongEnough ? "passport-ok" : "passport-warn");
  span.textContent = pp.validLongEnough
    ? `✓ Valid long enough (needs ${shortDate(pp.validUntilNeeded)}, ${pp.months} months after the trip)`
    : `Expires too soon: it must be valid until at least ${shortDate(pp.validUntilNeeded)}, ${pp.months} months after the trip`;
  return span;
}

/** The photo, linking to the full-size image; or why there isn't one. */
function photoFigure(figure, p, { small = false } = {}) {
  figure.replaceChildren();
  figure.classList.toggle("is-empty", !p.passport.hasPhoto);
  if (!p.passport.hasPhoto) {
    figure.append(el("p", null, small ? "No passport photo" : "No passport photo for this booking. It was made before customers were asked to upload one."));
    return;
  }
  const link = el("a");
  link.href = photoUrl(p.booking.reference);
  link.target = "_blank";
  link.rel = "noopener";
  link.title = "Open full size in a new tab";
  const img = el("img");
  img.alt = `Passport photo page of ${p.passport.fullName}`;
  img.decoding = "async";
  img.addEventListener("error", () => figure.replaceChildren(el("p", null, "The photo couldn't be loaded. Refresh and try again.")));
  img.src = link.href;
  link.append(img);
  figure.append(link);
  if (!small) figure.append(el("figcaption", null, "Click the photo to open it full size."));
}

function openPassport(p) {
  const pp = p.passport;
  const b = p.booking;
  $("passport-kicker").textContent = `Passport · ${b.reference}`;
  $("passport-heading").textContent = pp.fullName;
  $("passport-meta").textContent =
    `Lead traveler · ${tripOf(b)}, ${shortDate(b.start)} – ${shortDate(b.end)}` +
    (b.travelers > 1 ? ` · ${b.travelers} travelers: the team collects the companions' passports` : "");

  photoFigure($("passport-photo"), p);

  const age = ageOn(pp.birthDate);
  const details = $("passport-details");
  details.replaceChildren();
  for (const [term, value] of [
    ["Full name", pp.fullName],
    ["Passport number", el("span", "passport-number", pp.number)],
    ["Expiry date", shortDate(pp.expiry)],
    ["", expiryLine(pp)],
    ["Date of birth", `${shortDate(pp.birthDate)}${age != null ? ` (age ${age})` : ""}`],
    ["Nationality", pp.nationality],
    ["Gender", pp.gender],
    ["Email", pp.email],
    ["Phone", pp.phone],
    ["Account", `${p.customer} · ${p.email} · ID #${p.customerId}`],
  ]) {
    const div = el("div");
    if (!term) div.className = "passport-status";
    div.append(el("dt", null, term), el("dd"));
    div.lastChild.append(value);
    details.append(div);
  }
  passportDlg.showModal();
}

passportDlg.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) passportDlg.close();
});
// Drop the image once closed. The close event comes a moment later, so skip it if the dialog was reopened.
passportDlg.addEventListener("close", () => {
  if (!passportDlg.open) $("passport-photo").replaceChildren();
});

function passportButton(p) {
  const btn = el("button", "link-btn");
  btn.type = "button";
  btn.textContent = p.passport.hasPhoto ? "View passport" : "View passport (no photo)";
  if (!p.passport.validLongEnough) btn.append(el("span", "passport-flag", " · expires too soon"));
  btn.addEventListener("click", () => openPassport(p));
  return btn;
}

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
      el("small", null, p.reviewedBy ? `${dateTime(p.acceptedAt)} by ${p.reviewedBy}` : "Recorded before payment review")
    );
  }
  if (p.status === "rejected") {
    const reason = el("small", "pay-reason", `“${p.rejectionNote}”`);
    return cell(
      el("span", "pill pill--outdated", "Rejected"),
      el("small", null, `${dateTime(p.rejectedAt)}${p.reviewedBy ? ` by ${p.reviewedBy}` : ""}`),
      reason
    );
  }
  const accept = el("button", "btn-primary btn-small", "Accept");
  accept.type = "button";
  accept.addEventListener("click", () => openAccept(p));
  const reject = el("button", "btn-secondary btn-small btn-reject", "Reject");
  reject.type = "button";
  reject.addEventListener("click", () => openReject(p));
  const buttons = el("div", "pay-actions");
  buttons.append(accept, reject);
  return cell(el("span", "pill pill--pending", "Pending"), buttons);
}

function row(p) {
  const tr = el("tr");
  if (p.status === "pending") tr.className = "is-pending";
  tr.append(
    cell(dateTime(p.createdAt)),
    cell(el("strong", null, p.customer), el("small", null, `${p.email} · ID #${p.customerId}`), passportButton(p)),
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
      (!words ||
        `${p.customer} ${p.email} ${p.booking.reference} ${p.booking.city} ${p.passport.fullName} ${p.passport.number}`.toLowerCase().includes(words))
  );
  rows.replaceChildren(...shown.map(row));
  if (!shown.length) {
    const tr = el("tr");
    const td = el(
      "td",
      "table-empty",
      words ? "No payments match your search." : status === "pending" ? "No payments waiting for review." : status === "rejected" ? "No rejected payments." : "No payments yet."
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
  document.querySelector('[data-stat="rejected-cents"]').textContent = usd(counts.rejected.cents);
  document.querySelector('[data-stat="rejected-count"]').textContent = plural(counts.rejected.count, "payment");
  for (const k of ["pending", "accepted", "rejected"]) document.querySelector(`[data-count="${k}"]`).textContent = `(${counts[k].count})`;
  document.querySelector('[data-count=""]').textContent = `(${counts.pending.count + counts.accepted.count + counts.rejected.count})`;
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
  // Passport check: the photo, and the details to compare it with.
  const pp = p.passport;
  const check = $("accept-passport");
  const figure = el("figure", "passport-photo passport-photo--small");
  photoFigure(figure, p, { small: true });
  const facts = el("div", "passport-facts");
  facts.append(
    el("strong", null, "Passport"),
    el("span", null, `${pp.fullName} · ${pp.number}`),
    el("span", null, `${pp.nationality} · born ${shortDate(pp.birthDate)} · expires ${shortDate(pp.expiry)}`),
    expiryLine(pp)
  );
  const view = el("button", "btn-secondary btn-small", "View passport");
  view.type = "button";
  view.addEventListener("click", () => openPassport(p));
  facts.append(view);
  check.replaceChildren(figure, facts);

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

/* ---------- reject ---------- */
const reasonBox = $("reason-options");
for (const r of REASONS) {
  const label = el("label", "choice");
  const radio = el("input");
  radio.type = "radio";
  radio.name = "reason";
  radio.value = r.id;
  const text = el("span");
  text.append(el("strong", null, r.label));
  if (r.text) text.append(el("small", null, r.text));
  label.append(radio, text);
  reasonBox.append(label);
}

const syncCount = () => ($("reject-count").textContent = `${rejectNote.value.length} / ${MAX_NOTE} characters`);

function pickReason(id) {
  const r = REASONS.find((x) => x.id === id);
  rejectForm.elements.reason.value = id;
  rejectNote.value = r.text;
  syncCount();
  if (id === "custom") rejectNote.focus();
}

rejectForm.addEventListener("change", (e) => {
  if (e.target.name === "reason") pickReason(e.target.value);
});
rejectNote.addEventListener("input", () => {
  // Editing a preset keeps it selected; clearing it all means writing your own.
  if (!rejectNote.value.trim()) rejectForm.elements.reason.value = "custom";
  syncCount();
});

function openReject(p) {
  chosen = p;
  $("reject-heading").textContent = `${usd(p.amountCents)} from ${p.customer}`;
  $("reject-meta").textContent = `${p.kindLabel} · ${p.method} · ${p.booking.reference} · paid ${dateTime(p.createdAt)}`;
  pickReason(REASONS[0].id);
  rejectError.textContent = "";
  rejectDlg.showModal();
  rejectNote.focus();
}

rejectDlg.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) rejectDlg.close();
});

rejectForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy || !chosen) return;
  const note = rejectNote.value.trim();
  if (note.length < 5) {
    rejectError.textContent = "Write a message for the customer explaining why.";
    return rejectNote.focus();
  }
  busy = true;
  rejectBtn.disabled = true;
  const { res, body } = await api("POST", "/api/admin/payments/reject", { id: chosen.id, note });
  busy = false;
  rejectBtn.disabled = false;

  if (res?.status === 401 || res?.status === 403) return goToLogin();
  if (!res?.ok) {
    rejectError.textContent = body.error || "Something went wrong. Please try again.";
    if (res?.status === 409) await load();
    return;
  }
  rejectDlg.close();
  say(`Rejected ${usd(body.payment.amountCents)} for ${body.booking.reference}. The customer has been sent your message and can pay again.`);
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
