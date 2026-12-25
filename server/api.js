// API for the admin app: log in / out, the customer contract page, Contract Management,
// Payments, Destinations and Admin Activity.
// Exported as a connect-style middleware so it runs inside the Vite dev server
// (vite.config.js) and the production server (server/index.js).
//
// Accounts are the booking site's: same users and sessions tables, same password hashes and
// the same "gt_session" cookie. On one address (e.g. localhost), a visitor logged in on the
// booking site is logged in here too.
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db, q } from "./db.js";
import { catalog } from "./config.js";
import { BODY_LIMIT, deleteCountry, deleteTour, destinationList, saveCountry, saveTour } from "./destinations.js";
import { activityPage, logActivity } from "./activity.js";
import { deleteItem, deleteTopic, faqList, moveItem, moveTopic, saveItem, saveTopic } from "./faq.js";
import { MAX_NOTE, acceptPayment, paymentList, rejectPayment } from "./payments.js";
import {
  REF_RE,
  acceptContract,
  bookingContracts,
  contractDetail,
  contractList,
  createContract,
  readContractInput,
  saveContract,
  scopeText,
  tourOptions,
} from "./contracts.js";

const scrypt = promisify(scryptCb);
const COOKIE = "gt_session";
const SESSION_SECONDS = 60 * 60 * 24; // 1 day
const ADMIN_BODY_LIMIT = 256_000; // admins send whole contracts

/* ---------- passwords & sessions (same format as the booking site) ---------- */
async function verifyPassword(password, stored) {
  const [scheme, saltHex, keyHex] = String(stored).split("$");
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(expected, actual);
}
// So a login for an unknown email takes as long as one for a real account.
const DUMMY_HASH = await (async () => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${(await scrypt(randomBytes(12).toString("hex"), salt, 64)).toString("hex")}`;
})();

const sha256 = (s) => createHash("sha256").update(s).digest("hex");

function setCookie(res, value, maxAge, secure) {
  const parts = [`${COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (secure) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function readToken(req) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

function currentUser(req) {
  const token = readToken(req);
  return token ? q.sessionUser.get(sha256(token)) : undefined;
}

const publicUser = (u) => ({
  id: u.id,
  firstName: u.first_name,
  lastName: u.last_name,
  email: u.email,
  isAdmin: Boolean(u.is_admin),
});

/* ---------- login rate limit (in memory) ---------- */
const WINDOW_MS = 15 * 60 * 1000;
const LIMITS = { loginEmail: 8, loginIp: 30 };
const hits = new Map();
const liveEntry = (key) => {
  const a = hits.get(key);
  return a && Date.now() - a.first <= WINDOW_MS ? a : null;
};
const isLimited = (key, max) => (liveEntry(key)?.count ?? 0) >= max;
function hit(key) {
  const a = liveEntry(key);
  if (a) a.count++;
  else hits.set(key, { first: Date.now(), count: 1 });
}
setInterval(() => {
  const now = Date.now();
  for (const [key, a] of hits) if (now - a.first > WINDOW_MS) hits.delete(key);
}, 5 * 60 * 1000).unref();

// Behind a reverse proxy, set TRUST_PROXY=1 to use the visitor's X-Forwarded-For address.
function clientIp(req) {
  if (process.env.TRUST_PROXY === "1") {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || "unknown";
}

/** Where a request came from, for the activity log. */
const origin = (req) => ({ ip: clientIp(req), userAgent: String(req.headers["user-agent"] || "") });

/* ---------- helpers ---------- */
function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function readJson(req, maxBytes = 10_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error("Body too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

const str = (v) => (typeof v === "string" ? v.trim() : "");
const isSecure = (req) =>
  req.socket.encrypted || String(req.headers["x-forwarded-proto"] || "").startsWith("https");

/* ---------- log in / out ---------- */
async function login(req, res) {
  const body = await readJson(req);
  const email = str(body.email).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) return send(res, 422, { error: "Enter your email and password." });

  const ip = clientIp(req);
  const ipKey = `ip:${ip}`;
  const emailKey = `email:${ip}|${email}`;
  if (isLimited(ipKey, LIMITS.loginIp) || isLimited(emailKey, LIMITS.loginEmail)) {
    return send(res, 429, { error: "Too many attempts. Please wait a few minutes and try again." });
  }

  const user = q.userByEmail.get(email);
  const ok = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    hit(ipKey);
    hit(emailKey);
    // The activity log is for admins: only failed log ins to admin accounts are recorded.
    if (user?.is_admin) logActivity(user, "login_failed", { details: "Wrong password", ...origin(req) });
    return send(res, 401, { error: "Incorrect email or password." });
  }
  hits.delete(emailKey);

  q.touchLogin.run(user.id);
  if (user.is_admin) logActivity(user, "login", origin(req));
  const token = randomBytes(32).toString("base64url");
  q.insertSession.run(sha256(token), user.id, `+${SESSION_SECONDS} seconds`);
  setCookie(res, token, SESSION_SECONDS, isSecure(req));
  send(res, 200, { user: publicUser(user) });
}

function logout(req, res) {
  const token = readToken(req);
  if (token) {
    const user = q.sessionUser.get(sha256(token));
    if (user?.is_admin) logActivity(user, "logout", origin(req));
    q.deleteSession.run(sha256(token));
  }
  setCookie(res, "", 0, isSecure(req));
  send(res, 200, { ok: true });
}

function me(req, res) {
  const user = currentUser(req);
  send(res, 200, { user: user ? publicUser(user) : null });
}

/* ---------- customers: contract.html ---------- */
// GET /api/my-contracts → every booking of the logged-in user with its contracts.
function myContracts(req, res) {
  const user = currentUser(req);
  if (!user) return send(res, 401, { error: "Please log in to see your travel contracts." });
  send(res, 200, { bookings: q.userBookings.all(user.id).map(bookingContracts) });
}

// POST /api/my-contracts/accept { reference, contractId, version, accepted: true }
async function acceptMyContract(req, res) {
  const user = currentUser(req);
  if (!user) return send(res, 401, { error: "Please log in to accept your contract." });

  const body = await readJson(req);
  const ref = str(body.reference).toUpperCase();
  const b = REF_RE.test(ref) && q.userBooking.get(ref, user.id);
  if (!b) return send(res, 404, { error: "We couldn't find that booking on your account." });
  if (body.accepted !== true) return send(res, 422, { error: "Tick the box to confirm you agree to the contract." });

  const result = acceptContract(user, b, Number(body.contractId), Number(body.version), origin(req));
  const booking = bookingContracts(b);
  if (result.error) return send(res, result.status, { error: result.error, booking });
  send(res, result.created ? 201 : 200, { booking });
}

/* ---------- admins: Contract Management (index.html) ---------- */
function requireAdmin(req, res) {
  const user = currentUser(req);
  if (!user) send(res, 401, { error: "Please log in." });
  else if (!user.is_admin) send(res, 403, { error: "This page is for GlobeTrek administrators." });
  else return user;
  return null;
}

// GET /api/admin/contracts → all contracts + the package list for the "applies to" picker.
function adminListContracts(req, res) {
  if (!requireAdmin(req, res)) return;
  send(res, 200, { contracts: contractList(), tours: tourOptions() });
}

// GET /api/admin/contract?id=1 → draft, versions, acceptance records and customers covered.
function adminGetContract(req, res) {
  if (!requireAdmin(req, res)) return;
  const detail = contractDetail(Number(new URL(req.url, "http://localhost").searchParams.get("id")));
  if (!detail) return send(res, 404, { error: "That contract no longer exists." });
  send(res, 200, detail);
}

// POST /api/admin/contracts { title, body, status, appliesToAll, tours, bookings } → new draft
async function adminCreateContract(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const { data, errors } = readContractInput(await readJson(req, ADMIN_BODY_LIMIT));
  if (Object.keys(errors).length) return send(res, 422, { error: "Please fix the highlighted fields.", errors });
  const id = createContract(data, admin.id);
  logActivity(admin, "contract_created", {
    details: `"${data.title}" · Status: ${data.status[0].toUpperCase()}${data.status.slice(1)} · Applies to: ${scopeText(data)}`,
    contractId: id,
    ...origin(req),
  });
  send(res, 201, contractDetail(id));
}

// POST /api/admin/contract/save    { id, ...fields } → saves the draft (customers don't see it yet)
// POST /api/admin/contract/publish { id, ...fields } → saves, then publishes it as a new version
const adminSaveContract = (publish) => async (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const body = await readJson(req, ADMIN_BODY_LIMIT);
  const { data, errors } = readContractInput(body);
  if (Object.keys(errors).length) return send(res, 422, { error: "Please fix the highlighted fields.", errors });

  const result = saveContract(Number(body.id), data, admin.id, { publish });
  if (result.error) return send(res, result.status, { error: result.error, errors: result.errors });

  const notes = [...result.changes];
  if (result.unchanged) notes.push(`Text same as version ${result.unchanged}, so no new version`);
  logActivity(admin, result.published ? "version_published" : "draft_saved", {
    details:
      `"${data.title}"${result.published ? ` version ${result.published}` : ""}` +
      (notes.length ? ` · ${notes.join(" · ")}` : result.published ? "" : " · No changes"),
    contractId: Number(body.id),
    ...origin(req),
  });
  send(res, 200, { ...contractDetail(Number(body.id)), published: result.published, unchanged: result.unchanged ?? null });
};

// GET /api/admin/activity?action=login&q=text&before=<id>
//   → one page of the admin activity log, newest first (see server/activity.js).
function adminActivity(req, res) {
  if (!requireAdmin(req, res)) return;
  const p = new URL(req.url, "http://localhost").searchParams;
  send(res, 200, activityPage({
    action: p.get("action") || "",
    search: p.get("q") || "",
    before: Number(p.get("before")) || 0,
  }));
}

// GET /api/admin/payments?status=pending|accepted → payment records, newest first.
function adminPayments(req, res) {
  if (!requireAdmin(req, res)) return;
  send(res, 200, paymentList(new URL(req.url, "http://localhost").searchParams.get("status") || ""));
}

// GET /api/admin/passport-photo?ref=GT-XXXXXX → the lead traveler's passport photo for a booking.
// Admins only, never cached. Each admin's first look at a booking's passport (per 30 minutes) is
// written to the activity log.
const passportViews = new Map(); // "adminId|ref" → last logged (ms)
function adminPassportPhoto(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const ref = String(new URL(req.url, "http://localhost").searchParams.get("ref") || "").toUpperCase();
  const photo = /^GT-[A-Z0-9]{6}$/.test(ref) ? q.passportPhoto.get(ref) : null;
  if (!photo) return send(res, 404, { error: "There's no passport photo for this booking." });

  const key = `${admin.id}|${ref}`;
  if (!(Date.now() - (passportViews.get(key) ?? 0) < 30 * 60_000)) {
    passportViews.set(key, Date.now());
    logActivity(admin, "passport_viewed", { details: `Passport photo for ${ref}`, ref, ...origin(req) });
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", photo.mime);
  res.setHeader("Content-Length", photo.data.length);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'");
  res.end(Buffer.from(photo.data));
}

// POST /api/admin/payments/accept { id } → accepts a pending payment and takes it off the booking's balance.
async function adminAcceptPayment(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const body = await readJson(req);
  const result = acceptPayment(Number(body.id), admin);
  if (result.error) return send(res, result.status, { error: result.error });

  const { payment: p, booking: b } = result;
  const usd = (c) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  logActivity(admin, "payment_accepted", {
    details:
      `${p.kindLabel} of ${usd(p.amountCents)} (${p.method}) for booking ${b.reference} · ` +
      `Balance ${usd(b.balanceBeforeCents)} → ${usd(b.balanceCents)}${b.balanceCents ? "" : " (fully paid)"}`,
    ref: b.reference,
    ...origin(req),
  });
  send(res, 200, result);
}

// POST /api/admin/payments/reject { id, note } → rejects a pending payment; note is sent to the customer.
async function adminRejectPayment(req, res) {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const body = await readJson(req, MAX_NOTE * 4 + 1000);
  const result = rejectPayment(Number(body.id), admin, body.note);
  if (result.error) return send(res, result.status, { error: result.error });

  const { payment: p, booking: b } = result;
  const usd = (c) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  logActivity(admin, "payment_rejected", {
    details: `${p.kindLabel} of ${usd(p.amountCents)} (${p.method}) for booking ${b.reference} · Message: “${p.note}”`,
    ref: b.reference,
    ...origin(req),
  });
  send(res, 200, result);
}

/* ---------- admins: Destinations (destinations.html) ---------- */
// GET /api/admin/destinations → every country with its cities and dates.
function adminDestinations(req, res) {
  if (!requireAdmin(req, res)) return;
  send(res, 200, destinationList());
}

/** POST handlers for Destinations: run the change, log it, reply with the new list. */
const destinationRoute = (change, log) => async (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const result = change(await readJson(req, BODY_LIMIT));
  if (result.error) return send(res, result.status, { error: result.error, errors: result.errors });
  catalog.refresh(db);
  const [action, opts] = log(result);
  logActivity(admin, action, { ...opts, ...origin(req) });
  send(res, 200, { ...destinationList(), saved: result });
};
/* ---------- admins: FAQ (faq.html) ---------- */
// GET /api/admin/faq → every topic with all its questions, shown and hidden.
function adminFaq(req, res) {
  if (!requireAdmin(req, res)) return;
  send(res, 200, faqList());
}

/** POST handlers for the FAQ: run the change, log it, reply with the new list. */
const faqRoute = (change, log) => async (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const result = change(await readJson(req, 40_000));
  if (result.error) return send(res, result.status, { error: result.error, errors: result.errors });
  const [action, details] = log(result);
  logActivity(admin, action, { details, ...origin(req) });
  send(res, 200, { ...faqList(), saved: result });
};
const quote = (s) => `“${s.length > 80 ? `${s.slice(0, 79)}…` : s}”`;

// Activity entries: [action, { details }]
const withDetails = (action, details) => [action, { details }];

const routes = {
  "GET /api/admin/destinations": adminDestinations,
  // { id?, name, region, blurb, tag, visible, image? }
  "POST /api/admin/destinations/country": destinationRoute(saveCountry, (r) =>
    withDetails("country_saved", `${r.created ? "Added" : "Updated"} ${r.name}`)),
  "POST /api/admin/destinations/country/delete": destinationRoute((b) => deleteCountry(b.id), (r) =>
    withDetails("country_deleted", `Deleted ${r.name}`)),
  // { id?, country, city, price, nights, blurb, itinerary, slots: [{ start, seats }], image? }
  "POST /api/admin/destinations/tour": destinationRoute(saveTour, (r) =>
    withDetails("tour_saved", `${r.created ? "Added" : "Updated"} ${r.city}, ${r.countryName} · ${r.dates} departure date${r.dates === 1 ? "" : "s"}`)),
  "POST /api/admin/destinations/tour/delete": destinationRoute((b) => deleteTour(b.id), (r) =>
    withDetails("tour_deleted", `Deleted ${r.city}, ${r.countryName}`)),
  "GET /api/catalog/image": (req, res) => catalog.sendImage(db, req, res), // photos, same URL as on the booking site

  "GET /api/admin/faq": adminFaq,
  // { id?, topicId, question, answer, visible }
  "POST /api/admin/faq/item": faqRoute(saveItem, (r) =>
    ["faq_saved", `${r.created ? "Added" : "Updated"} ${quote(r.question)} in ${r.topicName}${r.visible ? "" : " (hidden)"}`]),
  "POST /api/admin/faq/item/delete": faqRoute((b) => deleteItem(b.id), (r) => ["faq_deleted", `Deleted ${quote(r.question)}`]),
  // { id, direction: "up" | "down" }
  "POST /api/admin/faq/item/move": faqRoute((b) => moveItem(b.id, b.direction), (r) => ["faq_reordered", `Moved ${quote(r.question)}`]),
  // { id?, name }
  "POST /api/admin/faq/topic": faqRoute(saveTopic, (r) =>
    ["faq_topic_saved", r.created ? `Added the topic ${r.name}` : r.oldName === r.name ? `Saved the topic ${r.name}` : `Renamed ${r.oldName} to ${r.name}`]),
  "POST /api/admin/faq/topic/delete": faqRoute((b) => deleteTopic(b.id), (r) => ["faq_topic_deleted", `Deleted the topic ${r.name}`]),
  "POST /api/admin/faq/topic/move": faqRoute((b) => moveTopic(b.id, b.direction), (r) => ["faq_reordered", `Moved the topic ${r.name}`]),

  "POST /api/login": login,
  "POST /api/logout": logout,
  "GET /api/me": me,
  "GET /api/my-contracts": myContracts,
  "POST /api/my-contracts/accept": acceptMyContract,
  "GET /api/admin/contracts": adminListContracts,
  "POST /api/admin/contracts": adminCreateContract,
  "GET /api/admin/contract": adminGetContract,
  "POST /api/admin/contract/save": adminSaveContract(false),
  "POST /api/admin/contract/publish": adminSaveContract(true),
  "GET /api/admin/activity": adminActivity,
  "GET /api/admin/payments": adminPayments,
  "GET /api/admin/passport-photo": adminPassportPhoto,
  "POST /api/admin/payments/accept": adminAcceptPayment,
  "POST /api/admin/payments/reject": adminRejectPayment,
};

export async function apiMiddleware(req, res, next) {
  const path = (req.url || "").split("?")[0];
  if (!path.startsWith("/api/")) return next();

  const handler = routes[`${req.method} ${path}`];
  if (!handler) return send(res, 404, { error: "Not found." });

  try {
    catalog.refresh(db); // destinations may have changed (here or on the booking site)
    await handler(req, res);
  } catch (err) {
    if (err.status) return send(res, err.status, { error: err.message });
    console.error("[admin api]", err);
    send(res, 500, { error: "Something went wrong. Please try again." });
  }
}
