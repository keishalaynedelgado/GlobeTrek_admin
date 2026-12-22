// Activity Log (activity.html): what customers and admins did, newest first.
// Filter by who (customers / admins / unknown accounts), by action, or search; "Show older
// activity" loads the next page. Data comes from GET /api/admin/activity (server/activity.js).
import { api, currentUser, goToLogin, showAdminBar } from "./api.js";

const $ = (id) => document.getElementById(id);
const messageBox = $("activity-message");
const section = $("activity");
const filters = $("activity-filters");
const actionSelect = $("a-action");
const searchBox = $("a-search");
const rows = $("activity-rows");
const moreBtn = $("load-more");
const errorLine = $("activity-error");

const ROLE = {
  customer: ["Customer", "accepted"],
  admin: ["Admin", "outdated"],
  unknown: ["Unknown account", "archived"],
};
// Actions that went wrong get a warning colour.
const WARN = new Set(["login_failed", "admin_removed", "payment_rejected"]);

let role = "";
let lastId = 0; // id of the oldest row shown, for "Show older activity"
let loading = 0; // bumps on each new search, so a slow older response can't overwrite a newer one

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

const dateTime = (iso) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  });

/** "Chrome on Windows" from a user-agent string (good enough for a log). */
function browserOf(ua) {
  if (!ua) return "";
  const browser =
    /Edg\//.test(ua) ? "Edge" :
    /OPR\/|Opera/.test(ua) ? "Opera" :
    /Firefox\//.test(ua) ? "Firefox" :
    /Chrome\//.test(ua) ? "Chrome" :
    /Safari\//.test(ua) ? "Safari" : "";
  const os =
    /Windows/.test(ua) ? "Windows" :
    /Android/.test(ua) ? "Android" :
    /iPhone|iPad/.test(ua) ? "iOS" :
    /Mac OS X/.test(ua) ? "macOS" :
    /Linux/.test(ua) ? "Linux" : "";
  return [browser, os].filter(Boolean).join(" on ") || "Other browser";
}

function showMessage(title, text) {
  section.hidden = true;
  messageBox.hidden = false;
  messageBox.replaceChildren(el("h2", null, title), el("p", null, text));
}

/* ---------- table ---------- */
function row(e) {
  const tr = el("tr");
  const [roleLabel, roleKind] = ROLE[e.role] ?? [e.role, "archived"];

  const who = e.name ? el("strong", null, e.name) : el("strong", null, e.email || "—");
  const whoMeta = el("small", null, [e.name ? e.email : null, e.userId ? `ID #${e.userId}` : null].filter(Boolean).join(" · "));

  const action = el("span", WARN.has(e.action) ? "activity-action activity-action--warn" : "activity-action", e.actionLabel);
  const links = [
    e.contractId ? `Contract #${e.contractId}` : null,
    e.reference ? `Booking ${e.reference}` : null,
  ].filter(Boolean).join(" · ");

  const from = el("small", null, browserOf(e.userAgent));
  if (e.userAgent) from.title = e.userAgent;

  tr.append(
    cell(dateTime(e.at)),
    cell(who, whoMeta.textContent ? whoMeta : null, el("span", `pill pill--${roleKind}`, roleLabel)),
    cell(action),
    cell(e.details || "—", links ? el("small", null, links) : null),
    cell(e.ip || (e.userAgent ? "" : "Command line"), from.textContent ? from : null)
  );
  return tr;
}

function emptyRow(text) {
  const tr = el("tr");
  const td = el("td", "table-empty", text);
  td.colSpan = 5;
  tr.append(td);
  return tr;
}

function renderCounts(counts) {
  const total = counts.customer + counts.admin + counts.unknown;
  document.querySelectorAll("[data-count]").forEach((span) => {
    const n = span.dataset.count ? counts[span.dataset.count] : total;
    span.textContent = `(${n.toLocaleString("en-US")})`;
  });
  // Hide "Unknown accounts" until someone tries to log in with an email that has no account.
  document.querySelector('[data-role="unknown"]').hidden = !counts.unknown && role !== "unknown";
}

/* ---------- loading ---------- */
/** Loads the first page (more = false) or the next older page (more = true). */
async function load(more = false) {
  const ticket = more ? loading : ++loading;
  const params = new URLSearchParams();
  if (role) params.set("role", role);
  if (actionSelect.value) params.set("action", actionSelect.value);
  if (searchBox.value.trim()) params.set("q", searchBox.value.trim());
  if (more) params.set("before", String(lastId));

  moreBtn.disabled = true;
  const { res, body } = await api("GET", `/api/admin/activity?${params}`);
  if (ticket !== loading) return false; // a newer search has started
  moreBtn.disabled = false;

  if (!res) return showMessage("Can't reach the server", body.error), false;
  if (res.status === 401) return goToLogin(), false;
  if (res.status === 403) return showMessage("Admins only", "Your account doesn't have admin access."), false;
  if (!res.ok) {
    if (section.hidden) return showMessage("Something went wrong", body.error || "We couldn't load the activity log."), false;
    errorLine.textContent = body.error || "We couldn't load the activity log.";
    return false;
  }
  errorLine.textContent = "";

  if (actionSelect.options.length === 1) {
    for (const a of body.actions) actionSelect.append(new Option(a.label, a.id));
  }
  renderCounts(body.counts);

  if (!more) rows.replaceChildren();
  for (const e of body.entries) rows.append(row(e));
  if (!rows.children.length) {
    const filtered = role || actionSelect.value || searchBox.value.trim();
    rows.append(emptyRow(filtered ? "No activity matches these filters." : "No activity recorded yet."));
  }
  if (body.entries.length) lastId = body.entries[body.entries.length - 1].id;
  moreBtn.hidden = !body.hasMore;
  return true;
}

document.querySelectorAll("[data-role]").forEach((btn) =>
  btn.addEventListener("click", () => {
    role = btn.dataset.role;
    document.querySelectorAll("[data-role]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    load();
  })
);
actionSelect.addEventListener("change", () => load());

let searchTimer = 0;
searchBox.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => load(), 300);
});
filters.addEventListener("submit", (e) => {
  e.preventDefault();
  clearTimeout(searchTimer);
  load();
});
$("refresh").addEventListener("click", () => load());
moreBtn.addEventListener("click", () => load(true));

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
