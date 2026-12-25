// Travel contracts: which contracts cover a booking, each customer's acceptance status,
// and the admin side (drafts, publishing numbered versions, who has accepted).
// HTTP handling is in server/api.js; tables are in server/db.js.
//
// How it fits together:
//   • An admin edits a contract's draft (title + text), status and who it applies to.
//   • "Publish" copies the draft into a new, numbered, never-changed version.
//   • Customers see the latest published version of every *active* contract covering their
//     booking, and accept that exact version. A newer version needs a new acceptance;
//     the old acceptance and the text it agreed to are kept.
import { db, q } from "./db.js";
import { TOURS, findCountry, findSlot, findTour } from "./config.js";

export const CONTRACT_STATUSES = ["active", "inactive", "archived"];
export const REF_RE = /^GT-[A-Z0-9]{6}$/;
const MAX_TITLE = 150;
const MAX_BODY = 50_000;
const MAX_BOOKING_LINKS = 200;


/** SQLite "YYYY-MM-DD HH:MM:SS" (UTC) → ISO string. */
const iso = (sqlite) => (sqlite ? `${sqlite.replace(" ", "T")}Z` : null);

function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function tripOf(b) {
  const tour = findTour(b.tour_id);
  const slot = findSlot(tour, b.slot_start);
  return {
    city: tour?.city ?? b.tour_id,
    countryName: (tour && findCountry(tour.country)?.name) || "",
    start: b.slot_start,
    end: slot?.end ?? b.slot_start,
  };
}

/* =================== customer side =================== */

/**
 * Contracts on one booking, as the customer sees them:
 *   contracts – active contracts covering it, latest version, with status
 *               "accepted" (this version) | "outdated" (an older version) | "pending" (never)
 *   past      – agreements on contracts that no longer apply (made inactive/archived or
 *               unlinked), with the text that was accepted. Read-only.
 */
export function bookingContracts(b) {
  const current = q.contractsForBooking.all({ tour: b.tour_id, ref: b.reference });

  // Rows come newest version first, so the first per contract is the latest acceptance.
  const latest = new Map();
  for (const a of q.bookingAcceptances.all(b.reference)) {
    if (!latest.has(a.contract_id)) latest.set(a.contract_id, a);
  }
  const acceptance = (a, withText) =>
    a && {
      version: a.version,
      status: a.status,
      acceptedAt: iso(a.accepted_at),
      ...(withText ? { title: a.title, body: a.body, publishedAt: iso(a.published_at) } : {}),
    };

  const contracts = current.map((c) => {
    const last = latest.get(c.id);
    const status = last?.version === c.version ? "accepted" : last ? "outdated" : "pending";
    return {
      id: c.id,
      version: c.version,
      title: c.title,
      body: c.body,
      publishedAt: iso(c.published_at),
      status,
      // For an outdated acceptance, include the old text so the customer can compare.
      acceptance: acceptance(last, status === "outdated"),
    };
  });

  const currentIds = new Set(current.map((c) => c.id));
  const past = [...latest.values()]
    .filter((a) => !currentIds.has(a.contract_id))
    .map((a) => ({ id: a.contract_id, ...acceptance(a, true) }));

  return { reference: b.reference, tourId: b.tour_id, travelers: b.travelers, ...tripOf(b), contracts, past };
}

export const pendingContracts = (view) => view.contracts.filter((c) => c.status !== "accepted");

/**
 * Records `user` accepting version `version` of contract `contractId` for booking `b`.
 * Returns { status, error } on failure, or { created } (false when it was already accepted).
 */
export function acceptContract(user, b, contractId, version, meta) {
  const c = q.contractsForBooking.all({ tour: b.tour_id, ref: b.reference }).find((x) => x.id === contractId);
  if (!c) return { status: 404, error: "This contract doesn't apply to your booking." };
  if (c.version !== version) {
    return { status: 409, error: "This contract was just updated. Please read the new version before accepting." };
  }
  return transaction(() => {
    const { changes } = q.insertAcceptance.run(
      user.id, b.reference, c.id, c.version_id, c.version,
      meta.ip?.slice(0, 64) ?? null, meta.userAgent?.slice(0, 300) ?? null
    );
    if (changes === 1) {
      q.insertMessage.run(
        user.id, "system", "GlobeTrek Booking",
        `Contract accepted for ${b.reference}`,
        `You accepted "${c.title}" (version ${c.version}) for your ${tripOf(b).city} trip. ` +
          "You can read it again any time from the contract link we sent you."
      );
    }
    return { created: changes === 1, title: c.title, version: c.version };
  });
}

/* =================== admin side =================== */

// Every tour on the Destinations page.
export const tourOptions = () =>
  Object.values(TOURS)
    .map((t) => ({ id: t.id, city: t.city, country: findCountry(t.country)?.name ?? t.country }));

/** Checks an admin's contract form. Returns { data, errors } (errors empty when valid). */
export function readContractInput(body) {
  const errors = {};
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const text = typeof body.body === "string" ? body.body.replace(/\r\n?/g, "\n").trim() : "";
  if (!title) errors.title = "Enter a title.";
  else if (title.length > MAX_TITLE) errors.title = `Keep the title under ${MAX_TITLE} characters.`;
  if (!text) errors.body = "Enter the contract terms.";
  else if (text.length > MAX_BODY) errors.body = `The contract is too long (max ${MAX_BODY.toLocaleString("en-US")} characters).`;

  const status = CONTRACT_STATUSES.includes(body.status) ? body.status : null;
  if (!status) errors.status = "Choose a status.";

  const appliesToAll = body.appliesToAll === true;
  const list = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === "string");
  const tours = [...new Set(list(body.tours))];
  const bookings = [...new Set(list(body.bookings).map((r) => r.trim().toUpperCase()).filter(Boolean))];

  if (!appliesToAll) {
    const badTour = tours.find((t) => !findTour(t));
    if (badTour) errors.tours = `Unknown package: ${badTour}.`;
    if (bookings.length > MAX_BOOKING_LINKS) {
      errors.bookings = `Link at most ${MAX_BOOKING_LINKS} bookings, or link the package instead.`;
    } else {
      const bad = bookings.filter((r) => !REF_RE.test(r) || !q.bookingExists.get(r));
      if (bad.length) errors.bookings = `No booking found for ${bad.join(", ")}.`;
    }
  }

  return {
    data: { title, body: text, status, appliesToAll, tours: appliesToAll ? [] : tours, bookings: appliesToAll ? [] : bookings },
    errors,
  };
}

function writeLinks(id, d) {
  q.clearContractLinks.run(id);
  for (const t of d.tours) q.insertContractLink.run(id, "tour", t);
  for (const r of d.bookings) q.insertContractLink.run(id, "booking", r);
}

const latestVersion = (id) => q.contractVersions.all(id)[0] ?? null;

/** Creates a contract (as a draft) and returns its id. */
export function createContract(d, adminId) {
  return transaction(() => {
    const id = Number(q.insertContract.run(d.title, d.body, d.status, d.appliesToAll ? 1 : 0, adminId).lastInsertRowid);
    writeLinks(id, d);
    return id;
  });
}

/**
 * Saves the draft, status and links. With `publish`, also publishes the draft as a new
 * version, unless its text is unchanged since the last version.
 * Returns { published: version number | null, unchanged?, changes: [what changed, in words] }
 * or { status, error, errors } on failure.
 */
export function saveContract(id, d, adminId, { publish = false } = {}) {
  const before = q.contractById.get(id);
  if (!before) return { status: 404, error: "That contract no longer exists." };
  if (publish && !d.appliesToAll && !d.tours.length && !d.bookings.length) {
    return {
      status: 422,
      error: "Choose who this contract applies to before publishing.",
      errors: { targets: "Pick “All bookings”, or at least one package or booking." },
    };
  }
  const changes = describeChanges(before, q.contractLinks.all(id), d);
  return transaction(() => {
    q.updateContract.run(d.title, d.body, d.status, d.appliesToAll ? 1 : 0, id);
    writeLinks(id, d);
    if (!publish) return { published: null, changes };
    const last = latestVersion(id);
    if (last && last.title === d.title && last.body === d.body) return { published: null, unchanged: last.version, changes };
    q.insertContractVersion.run(id, id, d.title, d.body, adminId);
    return { published: latestVersion(id).version, changes };
  });
}

const STATUS_LABEL = { active: "Active", inactive: "Inactive", archived: "Archived" };

/** What a save changes, in words for the activity log: ["Status: Active → Archived", …]. */
function describeChanges(before, links, d) {
  const out = [];
  if (before.title !== d.title) out.push(`Title: "${before.title}" → "${d.title}"`);
  if (before.body !== d.body) out.push("Terms edited");
  if (before.status !== d.status) out.push(`Status: ${STATUS_LABEL[before.status]} → ${STATUS_LABEL[d.status]}`);

  const was = scopeText({
    appliesToAll: Boolean(before.applies_to_all),
    tours: links.filter((l) => l.kind === "tour").map((l) => l.target),
    bookings: links.filter((l) => l.kind === "booking").map((l) => l.target),
  });
  const now = scopeText(d);
  if (was !== now) out.push(`Applies to: ${was} → ${now}`);
  return out;
}

/** "All bookings" or "Paris, Rome, GT-ABC234", for the activity log. */
export const scopeText = (d) =>
  d.appliesToAll
    ? "All bookings"
    : [...d.tours.map((t) => findTour(t)?.city ?? t).sort(), ...[...d.bookings].sort()].join(", ") || "nothing";

/** Contracts for the admin list. */
export function contractList() {
  return q.adminContracts.all().map((c) => ({
    id: c.id,
    title: c.title,
    status: c.status,
    appliesToAll: Boolean(c.applies_to_all),
    tourCount: Number(c.tour_links),
    bookingCount: Number(c.booking_links),
    version: c.version ?? 0,
    publishedAt: iso(c.published_at),
    hasUnpublishedChanges: c.version == null || c.v_title !== c.title || c.v_body !== c.body,
    acceptedCurrent: Number(c.accepted_current ?? 0),
    updatedAt: iso(c.updated_at),
  }));
}

/** Everything the admin editor shows for one contract, or null. */
export function contractDetail(id) {
  const c = q.contractById.get(id);
  if (!c) return null;

  const links = q.contractLinks.all(id);
  const tours = links.filter((l) => l.kind === "tour").map((l) => l.target);
  const bookings = links.filter((l) => l.kind === "booking").map((l) => l.target);

  const versions = q.contractVersions.all(id).map((v) => ({
    version: v.version,
    title: v.title,
    body: v.body,
    publishedAt: iso(v.published_at),
    publishedBy: [v.first_name, v.last_name].filter(Boolean).join(" ") || null,
    accepted: Number(v.accepted),
  }));
  const latest = versions[0] ?? null;

  const acceptances = q.contractAcceptances.all(id).map((a) => ({
    id: a.id,
    customerId: a.user_id,
    customer: `${a.first_name} ${a.last_name}`.trim(),
    email: a.email,
    reference: a.booking_reference,
    version: a.version,
    status: a.status,
    acceptedAt: iso(a.accepted_at),
  }));

  // Every booking the contract covers now, with its status on the latest version.
  const newest = new Map();
  for (const a of acceptances) {
    if ((newest.get(a.reference)?.version ?? 0) < a.version) newest.set(a.reference, a);
  }
  const tourSet = new Set(tours);
  const refSet = new Set(bookings);
  const customers = q.allBookings
    .all()
    .filter((b) => c.applies_to_all || tourSet.has(b.tour_id) || refSet.has(b.reference))
    .map((b) => {
      const a = newest.get(b.reference);
      return {
        reference: b.reference,
        customerId: b.user_id,
        customer: `${b.first_name} ${b.last_name}`.trim(),
        email: b.email,
        leadName: b.lead_name,
        ...tripOf(b),
        status: !latest ? "unpublished" : a?.version === latest.version ? "accepted" : a ? "outdated" : "pending",
        acceptedVersion: a?.version ?? null,
        acceptedAt: a?.acceptedAt ?? null,
      };
    });

  return {
    contract: {
      id: c.id,
      title: c.title,
      body: c.body,
      status: c.status,
      appliesToAll: Boolean(c.applies_to_all),
      tours,
      bookings,
      createdAt: iso(c.created_at),
      updatedAt: iso(c.updated_at),
      version: latest?.version ?? 0,
      hasUnpublishedChanges: !latest || latest.title !== c.title || latest.body !== c.body,
    },
    versions,
    acceptances,
    customers,
  };
}
