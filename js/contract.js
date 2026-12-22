// Customer contracts page: contract.html (every booking) or contract.html?ref=GT-XXXXXX (one).
// For each booking, shows the latest version of every contract that covers it, lets the
// customer accept it, and keeps past agreements readable. Admins send customers the link
// (Contract Management → Acceptances → Copy link).
import { currentUser, goToLogin, showAdminBar } from "./api.js";
import { renderContract } from "./contract-text.js";
import { dateRange, plural, shortDate } from "./format.js";

// "GlobeTrek" logo → the booking site. Set VITE_BOOKING_SITE_URL when building for production.
const SITE_URL = new URL(import.meta.env.VITE_BOOKING_SITE_URL || "http://localhost:5173/");
document.getElementById("site-link").href = SITE_URL.href;

const REF_RE = /^GT-[A-Z0-9]{6}$/;
const onlyRef = (new URLSearchParams(location.search).get("ref") || "").trim().toUpperCase();

const messageBox = document.getElementById("contract-message");
const list = document.getElementById("contract-bookings");
const allLink = document.getElementById("contract-all");
const live = document.getElementById("contract-live");

const dateTime = (iso) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const publishedOn = (iso) => shortDate(iso.slice(0, 10));

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function showMessage(title, text, action) {
  list.hidden = true;
  messageBox.hidden = false;
  messageBox.replaceChildren(el("h2", null, title), el("p", null, text));
  if (action) {
    const a = el("a", "btn-primary", action.label);
    a.href = action.href;
    messageBox.append(a);
  }
}

const PILL = {
  accepted: ["Accepted", "accepted"],
  outdated: ["Updated: please review", "outdated"],
  pending: ["Awaiting your acceptance", "pending"],
};

function pill(status) {
  const [label, kind] = PILL[status];
  return el("span", `contract-pill contract-pill--${kind}`, label);
}

/** The full terms in a scrollable box. */
function termsBox(text, label) {
  const box = el("div", "contract-text");
  box.tabIndex = 0; // so keyboard users can scroll it
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", label);
  renderContract(box, text);
  return box;
}

function contractCard(booking, c) {
  const card = el("article", `contract contract--${c.status}`);
  card.dataset.contract = String(c.id);
  const titleId = `c-${booking.reference}-${c.id}`;
  card.setAttribute("aria-labelledby", titleId);

  const head = el("header", "contract-head");
  const h3 = el("h3", null, c.title);
  h3.id = titleId;
  head.append(h3, pill(c.status));
  card.append(head, el("p", "contract-meta", `Version ${c.version} · Published ${publishedOn(c.publishedAt)}`));

  if (c.status === "outdated") {
    card.append(
      el(
        "p",
        "contract-note",
        `You accepted version ${c.acceptance.version} on ${dateTime(c.acceptance.acceptedAt)}. ` +
          "This contract has been updated since, so please read and accept the new version."
      )
    );
  }

  card.append(termsBox(c.body, `Full terms: ${c.title}`));

  if (c.status === "outdated") {
    const old = el("details", "contract-old");
    old.append(el("summary", null, `Read version ${c.acceptance.version}, which you accepted`));
    old.append(termsBox(c.acceptance.body, `${c.title}, version ${c.acceptance.version}`));
    card.append(old);
  }

  if (c.status === "accepted") {
    const done = el("p", "contract-accepted");
    done.tabIndex = -1;
    done.append(el("span", "contract-tick", "✓"), `You accepted version ${c.version} on ${dateTime(c.acceptance.acceptedAt)}.`);
    card.append(done);
    return card;
  }

  // Accept: tick the box, then press the button.
  const form = el("form", "contract-accept");
  form.noValidate = true;
  const label = el("label", "contract-check");
  const box = el("input");
  box.type = "checkbox";
  box.name = "agree";
  label.append(box, el("span", null, `I have read and agree to the ${c.title} (version ${c.version}).`));
  const error = el("p", "form-error");
  error.setAttribute("role", "alert");
  const btn = el("button", "btn-primary", "Accept Contract");
  btn.type = "submit";
  btn.disabled = true;
  box.addEventListener("change", () => {
    btn.disabled = !box.checked;
    error.textContent = "";
  });
  form.append(label, error, btn);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    accept(booking, c, form);
  });
  card.append(form);
  return card;
}

function pastList(booking) {
  const wrap = el("details", "contract-past");
  wrap.append(el("summary", null, `Past agreements (${booking.past.length})`));
  wrap.append(
    el("p", "contract-meta", "Contracts you accepted that no longer apply to this booking. Kept here for your records.")
  );
  for (const p of booking.past) {
    const item = el("div", "contract-past-item");
    item.append(
      el("h4", null, p.title),
      el("p", "contract-meta", `Version ${p.version} · Accepted ${dateTime(p.acceptedAt)}`),
      termsBox(p.body, `${p.title}, version ${p.version}`)
    );
    wrap.append(item);
  }
  return wrap;
}

function bookingSection(b) {
  const section = el("section", "contract-booking");
  section.id = `booking-${b.reference}`;
  const headingId = `h-${b.reference}`;
  section.setAttribute("aria-labelledby", headingId);

  const head = el("header", "contract-booking-head");
  const text = el("div");
  const h2 = el("h2", null, [b.city, b.countryName].filter(Boolean).join(", "));
  h2.id = headingId;
  text.append(h2, el("p", null, `${dateRange(b.start, b.end)} · ${plural(b.travelers, "traveler")} · Ref ${b.reference}`));
  head.append(text);

  const todo = b.contracts.filter((c) => c.status !== "accepted").length;
  if (b.contracts.length) {
    head.append(
      todo
        ? el("span", "contract-pill contract-pill--pending", `${todo} to accept`)
        : el("span", "contract-pill contract-pill--accepted", "All accepted")
    );
  }
  section.append(head);

  // Ones still to accept first.
  const ordered = [...b.contracts].sort((x, y) => Number(x.status === "accepted") - Number(y.status === "accepted"));
  if (ordered.length) ordered.forEach((c) => section.append(contractCard(b, c)));
  else {
    section.append(
      el("p", "contract-none", "There's no contract to sign for this booking yet. We'll let you know in your notifications when there is.")
    );
  }
  if (b.past.length) section.append(pastList(b));
  return section;
}

async function accept(booking, c, form) {
  const btn = form.querySelector("button");
  const error = form.querySelector(".form-error");
  btn.disabled = true;
  btn.textContent = "Saving…";

  let res = null;
  let body = {};
  try {
    res = await fetch("/api/my-contracts/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ reference: booking.reference, contractId: c.id, version: c.version, accepted: true }),
    });
    body = await res.json().catch(() => ({}));
  } catch {
    res = null;
  }

  if (!res) {
    btn.disabled = false;
    btn.textContent = "Accept Contract";
    error.textContent = "Can't reach the server. Check your connection and try again.";
    return;
  }
  if (res.status === 401) return goToLogin(); // session ended: log in, then come back here

  // The server sends the booking back on success and on "contract changed", so redraw it.
  if (body.booking) {
    const fresh = bookingSection(body.booking);
    document.getElementById(`booking-${booking.reference}`).replaceWith(fresh);
    const card = fresh.querySelector(`[data-contract="${c.id}"]`);
    if (res.ok) {
      live.textContent = `Contract accepted: ${c.title}.`;
      card?.querySelector(".contract-accepted")?.focus();
    } else if (card) {
      const err = card.querySelector(".form-error");
      if (err) err.textContent = body.error;
      card.scrollIntoView({ block: "start" });
    }
    return;
  }

  btn.disabled = false;
  btn.textContent = "Accept Contract";
  error.textContent = body.error || "Something went wrong. Please try again.";
}

async function start() {
  const user = await currentUser();
  if (!user) return goToLogin();
  showAdminBar(user); // name + Log Out in the top bar

  let res = null;
  let body = {};
  try {
    res = await fetch("/api/my-contracts", { credentials: "same-origin" });
    body = await res.json().catch(() => ({}));
  } catch {
    res = null;
  }
  if (!res) return showMessage("Can't reach the server", "Check your connection and refresh the page.");
  if (!res.ok) return showMessage("Something went wrong", body.error || "We couldn't load your contracts. Please try again.");

  let bookings = body.bookings || [];
  if (!bookings.length) {
    return showMessage("No bookings yet", "Your travel contracts will appear here once you book a trip.", {
      href: new URL("packages.html", SITE_URL).href,
      label: "Browse Packages",
    });
  }

  if (REF_RE.test(onlyRef)) {
    const one = bookings.filter((b) => b.reference === onlyRef);
    if (one.length) {
      bookings = one;
      allLink.hidden = false;
    }
  }

  // Bookings with something to accept first, then the rest (each group newest trip first).
  bookings = [...bookings].sort((a, b) => {
    const todo = (x) => x.contracts.some((c) => c.status !== "accepted");
    return Number(todo(b)) - Number(todo(a));
  });

  list.replaceChildren(...bookings.map(bookingSection));
  messageBox.hidden = true;
  list.hidden = false;
}

start();
