// Contract Management (index.html).
// Create and edit contracts, choose who they apply to, set Active / Inactive / Archived,
// preview, publish numbered versions, and see which customers have accepted.
// Data lives in the booking site (Travel_agency_booking/server/contracts.js), which keeps
// every published version and acceptance unchanged.
import { api, currentUser, goToLogin, showAdminBar } from "./api.js";
import { FORMAT_HINT, renderContract } from "./contract-text.js";
import { showErrors, wireFieldErrors } from "./forms.js";

const $ = (id) => document.getElementById(id);
const messageBox = $("admin-message");
const layout = $("admin-layout");
const newBtn = $("new-contract");
const listEl = $("contract-list");
const editorEmpty = $("editor-empty");
const editorBody = $("editor-body");
const heading = $("editor-title");
const stateLine = $("editor-state");
const flash = $("flash");
const form = $("contract-form");
const f = form.elements;
const tourBox = $("tour-options");
const scopeSelected = $("scope-selected");
const statusHelp = $("status-help");
const dlg = $("preview-dialog");
const publishBtn = $("publish-btn");

const STATUS = {
  active: ["Active", "Customers covered by this contract see its latest published version and are asked to accept it."],
  inactive: ["Inactive", "Hidden from customers for now. Acceptances already given are kept."],
  archived: ["Archived", "Retired: hidden from customers and listed under Archived. Acceptances already given are kept."],
};
const CUSTOMER_STATUS = {
  accepted: ["Accepted", "accepted"],
  outdated: ["Accepted an older version", "outdated"],
  pending: ["Not accepted yet", "pending"],
  unpublished: ["Not published", "pending"],
};

let contracts = [];
let tours = [];
let detail = null; // the open contract (server detail), or null for a new one
let filter = "all";
let dirty = false;
let busy = false;

/* =================== helpers =================== */
const dateTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "—";
/** "2027-05-09" → "May 9, 2027" */
const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const pill = (label, kind) => el("span", `pill pill--${kind}`, label);
const statusPill = (status) =>
  pill(STATUS[status][0], status === "active" ? "accepted" : status === "inactive" ? "pending" : "archived");

function showMessage(title, text, action) {
  layout.hidden = true;
  newBtn.hidden = true;
  messageBox.hidden = false;
  messageBox.replaceChildren(el("h2", null, title), el("p", null, text));
  if (action) {
    const a = el("a", "btn-primary", action.label);
    a.href = action.href;
    messageBox.append(a);
  }
}

const formError = (msg) => (form.querySelector('[data-error="form"]').textContent = msg || "");
const previewError = (msg) => (dlg.querySelector('[data-error="preview"]').textContent = msg || "");

let flashTimer = 0;
function say(text) {
  flash.textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (flash.textContent = ""), 8000);
}

const confirmDiscard = () => !dirty || confirm("You have unsaved changes to this contract. Discard them?");

/* =================== list =================== */
function coverage(c) {
  if (c.appliesToAll) return "All bookings";
  const parts = [c.tourCount && plural(c.tourCount, "package"), c.bookingCount && plural(c.bookingCount, "booking")].filter(Boolean);
  return parts.length ? parts.join(", ") : "Not linked to any package yet";
}

function renderList() {
  const shown = contracts.filter((c) => filter === "all" || c.status === filter);
  listEl.replaceChildren();
  if (!shown.length) {
    listEl.append(el("li", "items-empty", filter === "all" ? "No contracts yet. Create your first one." : `No ${filter} contracts.`));
    return;
  }
  for (const c of shown) {
    const li = el("li");
    const btn = el("button", "item");
    btn.type = "button";
    if (detail?.contract.id === c.id) btn.setAttribute("aria-current", "true");

    const top = el("span", "item-top");
    top.append(el("strong", null, c.title), statusPill(c.status));
    const meta = el(
      "span",
      "item-meta",
      [
        c.version ? `v${c.version}` : "Not published",
        c.version && c.hasUnpublishedChanges ? "unpublished changes" : null,
        coverage(c),
        c.version ? `${c.acceptedCurrent} accepted v${c.version}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    );
    btn.append(top, meta);
    btn.addEventListener("click", () => {
      if (detail?.contract.id === c.id || !confirmDiscard()) return;
      openContract(c.id);
    });
    li.append(btn);
    listEl.append(li);
  }
}

/** Loads the contract list. Returns false (after showing why) when it can't. */
async function loadList() {
  const { res, body } = await api("GET", "/api/admin/contracts");
  if (!res) return showMessage("Can't reach the booking server", body.error), false;
  if (res.status === 401) return goToLogin(), false;
  if (res.status === 403) return showMessage("Admins only", "Your account doesn't have admin access."), false;
  if (!res.ok) return showMessage("Something went wrong", body.error || "We couldn't load the contracts."), false;
  contracts = body.contracts;
  if (!tours.length) {
    tours = body.tours;
    renderTourOptions();
  }
  renderList();
  return true;
}

document.querySelectorAll("[data-filter]").forEach((btn) =>
  btn.addEventListener("click", () => {
    filter = btn.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    renderList();
  })
);

/* =================== editor =================== */
function renderTourOptions() {
  const byCountry = new Map();
  for (const t of tours) {
    if (!byCountry.has(t.country)) byCountry.set(t.country, []);
    byCountry.get(t.country).push(t);
  }
  tourBox.replaceChildren();
  for (const [country, list] of byCountry) {
    const group = el("div", "tour-group");
    group.append(el("p", null, country));
    for (const t of list) {
      const label = el("label", "choice");
      const box = el("input");
      box.type = "checkbox";
      box.name = "tours";
      box.value = t.id;
      label.append(box, ` ${t.city}`);
      group.append(label);
    }
    tourBox.append(group);
  }
}

const syncScope = () => (scopeSelected.hidden = f.scope.value === "all");
const syncStatusHelp = () => (statusHelp.textContent = STATUS[f.status.value][1]);

function fillForm(c) {
  f.title.value = c?.title ?? "";
  f.body.value = c?.body ?? "";
  f.status.value = c?.status ?? "active";
  f.scope.value = c?.appliesToAll ? "all" : "selected";
  const linked = new Set(c?.tours ?? []);
  form.querySelectorAll('input[name="tours"]').forEach((box) => (box.checked = linked.has(box.value)));
  f.bookings.value = (c?.bookings ?? []).join(", ");
  showErrors(form, {});
  formError("");
  syncScope();
  syncStatusHelp();
  dirty = false;
}

function collect() {
  return {
    id: detail?.contract.id,
    title: f.title.value.trim(),
    body: f.body.value,
    status: f.status.value,
    appliesToAll: f.scope.value === "all",
    tours: [...form.querySelectorAll('input[name="tours"]:checked')].map((box) => box.value),
    bookings: f.bookings.value.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean),
  };
}

function renderState() {
  const c = detail?.contract;
  heading.textContent = c ? c.title : "New contract";
  if (!c) stateLine.textContent = "Not saved yet.";
  else if (!c.version) stateLine.textContent = `Contract #${c.id} · Draft, not published yet.`;
  else {
    stateLine.textContent =
      `Contract #${c.id} · Version ${c.version} published ${dateTime(detail.versions[0].publishedAt)}` +
      (c.hasUnpublishedChanges ? " · Draft has unpublished changes" : "");
  }
  document.querySelector('[data-count="versions"]').textContent = detail ? `(${detail.versions.length})` : "";
  document.querySelector('[data-count="acceptances"]').textContent = detail ? `(${detail.acceptances.length})` : "";
  document.querySelectorAll('[data-view="versions"], [data-view="acceptances"]').forEach((b) => (b.disabled = !detail));
}

function showView(view) {
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
  document.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== view));
}
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));

/* ---------- versions ---------- */
function renderVersions() {
  const list = $("version-list");
  list.replaceChildren();
  if (!detail?.versions.length) {
    list.append(el("li", "items-empty", "Not published yet. Use Preview & Publish to publish version 1."));
    return;
  }
  for (const v of detail.versions) {
    const li = el("li", "version");
    const text = el("div");
    text.append(
      el("strong", null, `Version ${v.version}${v === detail.versions[0] ? " (current)" : ""}`),
      el("span", null, `${v.title} · Published ${dateTime(v.publishedAt)}${v.publishedBy ? ` by ${v.publishedBy}` : ""} · ${plural(v.accepted, "acceptance")}`)
    );
    const btn = el("button", "btn-secondary btn-small", "View");
    btn.type = "button";
    btn.addEventListener("click", () => openVersion(v));
    li.append(text, btn);
    list.append(li);
  }
}

/* ---------- acceptances ---------- */
/** A table cell; each part (text or element) goes on its own line. */
function cell(...parts) {
  const td = el("td");
  parts.forEach((p, i) => {
    if (i) td.append(el("br"));
    td.append(p);
  });
  return td;
}

/** The customer's contract page for one booking, on this app (contract.html). */
const customerLink = (ref) => new URL(`/contract.html?ref=${encodeURIComponent(ref)}`, location.origin).href;

function copyLinkButton(ref) {
  const btn = el("button", "btn-secondary btn-small", "Copy link");
  btn.type = "button";
  btn.title = customerLink(ref);
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(customerLink(ref));
      say(`Link for ${ref} copied. Paste it into your email or chat to the customer.`);
    } catch {
      prompt("Copy this link for the customer:", customerLink(ref));
    }
  });
  return btn;
}

function emptyRow(tbody, cols, text) {
  const tr = el("tr");
  const td = el("td", "table-empty", text);
  td.colSpan = cols;
  tr.append(td);
  tbody.append(tr);
}

function renderAcceptances() {
  const { contract, customers, acceptances } = detail;
  const accepted = customers.filter((c) => c.status === "accepted").length;
  const outdated = customers.filter((c) => c.status === "outdated").length;
  $("accept-summary").textContent = !contract.version
    ? "Publish this contract to start collecting acceptances."
    : `Version ${contract.version} accepted on ${accepted} of ${plural(customers.length, "covered booking")}.` +
      (outdated ? ` ${outdated} accepted an older version and must accept again.` : "");

  const rows = $("customer-rows");
  rows.replaceChildren();
  if (!customers.length) emptyRow(rows, 5, "No bookings are covered by this contract yet.");
  for (const c of customers) {
    const [label, kind] = CUSTOMER_STATUS[c.status];
    const tr = el("tr");
    tr.append(
      cell(el("strong", null, c.customer), el("small", null, c.email)),
      cell(el("strong", null, c.reference), el("small", null, `${[c.city, c.countryName].filter(Boolean).join(", ")} · departs ${shortDate(c.start)}`)),
      cell(pill(c.status === "outdated" ? `Accepted v${c.acceptedVersion}, needs v${contract.version}` : label, kind)),
      cell(c.acceptedAt ? `${dateTime(c.acceptedAt)} (v${c.acceptedVersion})` : "—"),
      cell(copyLinkButton(c.reference))
    );
    rows.append(tr);
  }

  const records = $("record-rows");
  records.replaceChildren();
  if (!acceptances.length) emptyRow(records, 6, "No customer has accepted this contract yet.");
  for (const a of acceptances) {
    const tr = el("tr");
    tr.append(
      cell(dateTime(a.acceptedAt)),
      cell(el("strong", null, a.customer), el("small", null, a.email)),
      cell(`#${a.customerId}`),
      cell(a.reference),
      cell(`#${contract.id} · v${a.version}`),
      cell(pill(a.status === "accepted" ? "Accepted" : a.status, "accepted"))
    );
    records.append(tr);
  }
}

function renderDetail() {
  renderState();
  if (detail) {
    renderVersions();
    renderAcceptances();
  }
  renderList();
}

/* ---------- open / new ---------- */
function showEditor() {
  editorEmpty.hidden = true;
  editorBody.hidden = false;
}

async function openContract(id) {
  const { res, body } = await api("GET", `/api/admin/contract?id=${encodeURIComponent(id)}`);
  if (res?.status === 401) return goToLogin();
  if (!res?.ok) return say(body.error || "Couldn't open that contract.");
  detail = body;
  fillForm(detail.contract);
  showEditor();
  showView("edit");
  renderDetail();
  history.replaceState(null, "", `?id=${id}`);
  heading.focus({ preventScroll: true });
}

function newContract() {
  if (!confirmDiscard()) return;
  detail = null;
  fillForm(null);
  showEditor();
  showView("edit");
  renderDetail();
  history.replaceState(null, "", location.pathname);
  f.title.focus();
}
newBtn.addEventListener("click", newContract);

for (const type of ["input", "change"]) {
  form.addEventListener(type, (e) => {
    dirty = true;
    if (e.target.name === "scope") syncScope();
    if (e.target.name === "status") syncStatusHelp();
  });
}
window.addEventListener("beforeunload", (e) => {
  if (dirty) e.preventDefault();
});

/* =================== save / publish =================== */
function setBusy(on) {
  busy = on;
  form.querySelectorAll("[data-action]").forEach((b) => (b.disabled = on));
  publishBtn.disabled = on;
}

/** Saves the form; with publish, also publishes a new version. Returns true on success. */
async function save(publish) {
  if (busy) return false;
  const data = collect();
  showErrors(form, {});
  formError("");
  previewError("");
  setBusy(true);

  let r;
  if (!detail) {
    r = await api("POST", "/api/admin/contracts", data);
    if (r.res?.ok) {
      detail = r.body; // created: keep it even if publishing fails below
      dirty = false;
      if (publish) r = await api("POST", "/api/admin/contract/publish", { ...data, id: detail.contract.id });
    }
  } else {
    r = await api("POST", publish ? "/api/admin/contract/publish" : "/api/admin/contract/save", data);
  }
  setBusy(false);

  if (!r.res?.ok) {
    if (r.res?.status === 401 || r.res?.status === 403) {
      dirty = false;
      goToLogin();
      return false;
    }
    if (dlg.open) dlg.close();
    await loadList();
    renderDetail();
    showErrors(form, r.body.errors || {});
    formError(r.body.error || "Something went wrong. Please try again.");
    return false;
  }

  if (r.body.contract) detail = r.body;
  fillForm(detail.contract);
  await loadList();
  renderDetail();
  history.replaceState(null, "", `?id=${detail.contract.id}`);
  say(
    r.body.published
      ? `Version ${r.body.published} published. Customers covered will be asked to accept it.`
      : r.body.unchanged
        ? `Saved. The text is the same as version ${r.body.unchanged}, so no new version was published.`
        : "Draft saved. Customers won't see text changes until you publish."
  );
  return true;
}

form.querySelector('[data-action="save"]').addEventListener("click", () => save(false));

/* =================== preview dialog =================== */
dlg.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) dlg.close();
});

function openPreview() {
  const data = collect();
  const errors = {};
  if (!data.title) errors.title = "Enter a title.";
  if (!data.body.trim()) errors.body = "Enter the contract terms.";
  if (!showErrors(form, errors)) return;

  const latest = detail?.versions[0];
  const unchanged = latest && latest.title === data.title && latest.body === data.body.replace(/\r\n?/g, "\n").trim();
  const next = (latest?.version ?? 0) + 1;

  $("preview-kicker").textContent = "Preview: as customers will see it";
  $("preview-heading").textContent = data.title;
  $("preview-meta").textContent = unchanged ? `Version ${latest.version} (already published)` : `Version ${next} · not published yet`;
  renderContract($("preview-text"), data.body);

  const notes = [];
  if (unchanged) notes.push(`The text is the same as version ${latest.version}, so publishing only saves your status and "applies to" changes.`);
  if (data.status !== "active") notes.push(`This contract is ${STATUS[data.status][0].toLowerCase()}, so customers won't see it until you set it to Active.`);
  const note = $("preview-note");
  note.textContent = notes.join(" ");
  note.hidden = !notes.length;

  publishBtn.hidden = false;
  publishBtn.textContent = unchanged ? "Save Changes" : `Publish Version ${next}`;
  previewError("");
  dlg.showModal();
}

function openVersion(v) {
  $("preview-kicker").textContent = "Published version";
  $("preview-heading").textContent = v.title;
  $("preview-meta").textContent =
    `Version ${v.version} · Published ${dateTime(v.publishedAt)}${v.publishedBy ? ` by ${v.publishedBy}` : ""} · ${plural(v.accepted, "acceptance")}`;
  renderContract($("preview-text"), v.body);
  $("preview-note").hidden = true;
  publishBtn.hidden = true;
  previewError("");
  dlg.showModal();
}

form.querySelector('[data-action="preview"]').addEventListener("click", openPreview);
publishBtn.addEventListener("click", async () => {
  if (await save(true)) dlg.close();
});

/* =================== start =================== */
async function start() {
  $("format-hint").textContent = FORMAT_HINT;
  wireFieldErrors(form);

  const user = await currentUser();
  if (!user) return goToLogin();
  if (!user.isAdmin) {
    return showMessage("Admins only", "Your account doesn't have admin access.", { href: "/login.html", label: "Log in as an admin" });
  }
  showAdminBar(user);
  if (!(await loadList())) return;

  messageBox.hidden = true;
  layout.hidden = false;
  newBtn.hidden = false;

  const wanted = Number(new URLSearchParams(location.search).get("id"));
  const first = contracts.find((c) => c.id === wanted) ?? contracts.find((c) => c.status !== "archived") ?? contracts[0];
  if (first) await openContract(first.id);
}

start();
