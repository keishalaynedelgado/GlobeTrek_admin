// The admin app's view of the booking site's SQLite database (node:sqlite, Node 22.5+).
// The booking site owns users, sessions, bookings and messages; this file only adds the
// contract tables, the activity log and the users.is_admin flag, and never changes the booking tables otherwise.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DB_PATH } from "./config.js";

if (!existsSync(DB_PATH)) {
  throw new Error(
    `Booking database not found at ${DB_PATH}. Start the booking site once (npm run dev in Travel_agency_booking) so it creates it, or set DB_PATH.`
  );
}

export const db = new DatabaseSync(DB_PATH);

// Both apps use the file at once: wait up to 5 s for the other one instead of failing.
db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");

const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
const missing = ["users", "sessions", "bookings", "messages"].filter((t) => !tables.has(t));
if (missing.length) {
  throw new Error(`${DB_PATH} isn't the booking site's database (missing tables: ${missing.join(", ")}).`);
}
// Payment records are made by the booking site (Travel_agency_booking/server/db.js), which also
// upgrades the table (rejections were added later).
const paymentsSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'").get()?.sql ?? "";
if (!paymentsSql.includes("'rejected'")) {
  throw new Error(
    `${DB_PATH} needs the latest payments table. Update the booking site and start it once (npm run dev in Travel_agency_booking), then restart this app.`
  );
}

db.exec(`
  -- A contract's title/body here are the admin's working draft. Customers never see the
  -- draft: publishing copies it into contract_versions as a new, numbered version.
  -- Customers only see contracts that are 'active' and have at least one published version.
  CREATE TABLE IF NOT EXISTS contracts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    title          TEXT    NOT NULL,
    body           TEXT    NOT NULL,
    status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'archived')),
    applies_to_all INTEGER NOT NULL DEFAULT 0, -- 1 = every booking; 0 = only contract_links
    created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- Published versions. Never changed or deleted (see triggers below), so customers'
  -- past agreements always point at the exact text they accepted.
  CREATE TABLE IF NOT EXISTS contract_versions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    contract_id  INTEGER NOT NULL REFERENCES contracts(id),
    version      INTEGER NOT NULL,
    title        TEXT    NOT NULL,
    body         TEXT    NOT NULL,
    published_by INTEGER REFERENCES users(id),
    published_at TEXT    NOT NULL DEFAULT (datetime('now')),
    UNIQUE (contract_id, version)
  );

  -- Which travel packages (tour ids) or single bookings (references) a contract covers.
  CREATE TABLE IF NOT EXISTS contract_links (
    contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
    kind        TEXT    NOT NULL CHECK (kind IN ('tour', 'booking')),
    target      TEXT    NOT NULL,
    PRIMARY KEY (contract_id, kind, target)
  );

  -- One row per customer acceptance of one contract version for one booking.
  -- Accepting a newer version adds a new row; old rows are kept (and can't be changed).
  CREATE TABLE IF NOT EXISTS contract_acceptances (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id             INTEGER NOT NULL REFERENCES users(id),
    booking_reference   TEXT    NOT NULL REFERENCES bookings(reference),
    contract_id         INTEGER NOT NULL REFERENCES contracts(id),
    contract_version_id INTEGER NOT NULL REFERENCES contract_versions(id),
    version             INTEGER NOT NULL,
    status              TEXT    NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted')),
    accepted_at         TEXT    NOT NULL DEFAULT (datetime('now')),
    ip_address          TEXT,
    user_agent          TEXT,
    UNIQUE (booking_reference, contract_version_id)
  );

  CREATE INDEX IF NOT EXISTS idx_acceptances_contract ON contract_acceptances(contract_id);
  CREATE INDEX IF NOT EXISTS idx_acceptances_booking ON contract_acceptances(booking_reference);

  -- Historical agreements are write-once.
  CREATE TRIGGER IF NOT EXISTS contract_versions_no_update BEFORE UPDATE ON contract_versions
    BEGIN SELECT RAISE(ABORT, 'Published contract versions cannot be changed'); END;
  CREATE TRIGGER IF NOT EXISTS contract_versions_no_delete BEFORE DELETE ON contract_versions
    BEGIN SELECT RAISE(ABORT, 'Published contract versions cannot be deleted'); END;
  CREATE TRIGGER IF NOT EXISTS contract_acceptances_no_update BEFORE UPDATE ON contract_acceptances
    BEGIN SELECT RAISE(ABORT, 'Contract acceptances cannot be changed'); END;
  CREATE TRIGGER IF NOT EXISTS contract_acceptances_no_delete BEFORE DELETE ON contract_acceptances
    BEGIN SELECT RAISE(ABORT, 'Contract acceptances cannot be deleted'); END;

  -- Activity log: what customers and admins did in this app (logins, acceptances, contract
  -- edits, admin access changes). Names and emails are copied in at the time, and user_id has
  -- no foreign key, so a row stays readable (and the booking site can still delete accounts).
  CREATE TABLE IF NOT EXISTS activity_log (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at        TEXT    NOT NULL DEFAULT (datetime('now')),
    role              TEXT    NOT NULL CHECK (role IN ('customer', 'admin', 'unknown')),
    action            TEXT    NOT NULL,
    user_id           INTEGER,
    user_name         TEXT,
    user_email        TEXT,
    details           TEXT    NOT NULL DEFAULT '',
    contract_id       INTEGER,
    booking_reference TEXT,
    ip_address        TEXT,
    user_agent        TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_activity_role ON activity_log(role, id);
  CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_log(user_id, id);

  -- The log is append-only.
  CREATE TRIGGER IF NOT EXISTS activity_log_no_update BEFORE UPDATE ON activity_log
    BEGIN SELECT RAISE(ABORT, 'Activity log entries cannot be changed'); END;
  CREATE TRIGGER IF NOT EXISTS activity_log_no_delete BEFORE DELETE ON activity_log
    BEGIN SELECT RAISE(ABORT, 'Activity log entries cannot be deleted'); END;
`);

// Destinations added on the Destinations page: tables made by the booking site (Travel_agency_booking/server/db.js).
const catalogTables = ["catalog_images", "catalog_countries", "catalog_tours", "catalog_slots"];
if (catalogTables.some((t) => !tables.has(t))) {
  throw new Error(
    `${DB_PATH} has no destination tables yet. Update the booking site and start it once (npm run dev in Travel_agency_booking), then restart this app.`
  );
}

// FAQ page questions: tables made by the booking site, which shows them on faq.html.
if (!tables.has("faq_topics") || !tables.has("faq_items")) {
  throw new Error(
    `${DB_PATH} has no FAQ tables yet. Update the booking site and start it once (npm run dev in Travel_agency_booking), then restart this app.`
  );
}

// Passport photos customers upload when booking: a table made by the booking site.
if (!tables.has("passport_photos")) {
  throw new Error(
    `${DB_PATH} has no passport photo table yet. Update the booking site and start it once (npm run dev in Travel_agency_booking), then restart this app.`
  );
}

// Admins can manage contracts. Grant with: npm run admin -- <email>
if (!db.prepare("PRAGMA table_info(users)").all().some((c) => c.name === "is_admin")) {
  db.exec("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
}

export const q = {
  /* ---------- accounts & sessions (the booking site's tables) ---------- */
  userByEmail: db.prepare("SELECT * FROM users WHERE email = ?"),
  touchLogin: db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?"),
  setAdmin: db.prepare("UPDATE users SET is_admin = ? WHERE id = ?"),
  insertSession: db.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))"
  ),
  sessionUser: db.prepare(`
    SELECT u.id, u.first_name, u.last_name, u.email, u.is_admin
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > datetime('now')
  `),
  deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),

  /* ---------- bookings (read only) ---------- */
  userBooking: db.prepare(`
    SELECT reference, tour_id, slot_start, travelers, lead_name, status
    FROM bookings WHERE reference = ? AND user_id = ?
  `),
  userBookings: db.prepare(`
    SELECT reference, tour_id, slot_start, travelers, lead_name, status
    FROM bookings WHERE user_id = ? AND status != 'cancelled'
    ORDER BY slot_start DESC
  `),
  allBookings: db.prepare(`
    SELECT b.reference, b.tour_id, b.slot_start, b.lead_name, b.user_id, u.first_name, u.last_name, u.email
    FROM bookings b JOIN users u ON u.id = b.user_id
    WHERE b.status != 'cancelled' ORDER BY b.slot_start, b.reference
  `),
  bookingExists: db.prepare("SELECT 1 FROM bookings WHERE reference = ?"),

  // A note in the customer's notification bell on the booking site.
  insertMessage: db.prepare(
    "INSERT INTO messages (user_id, channel, sender, subject, body) VALUES (?, ?, ?, ?, ?)"
  ),

  /* ---------- contracts: customers ---------- */
  // Active contracts with a published version that cover a booking (by its tour or its
  // reference), each with its latest published version.
  contractsForBooking: db.prepare(`
    SELECT c.id, v.id AS version_id, v.version, v.title, v.body, v.published_at
    FROM contracts c
    JOIN contract_versions v ON v.contract_id = c.id
     AND v.version = (SELECT MAX(version) FROM contract_versions WHERE contract_id = c.id)
    WHERE c.status = 'active'
      AND (c.applies_to_all = 1 OR EXISTS (
        SELECT 1 FROM contract_links l WHERE l.contract_id = c.id
          AND ((l.kind = 'tour' AND l.target = :tour) OR (l.kind = 'booking' AND l.target = :ref))
      ))
    ORDER BY c.id
  `),
  // Every acceptance on a booking, newest version first, with the exact text accepted.
  bookingAcceptances: db.prepare(`
    SELECT a.contract_id, a.contract_version_id, a.version, a.status, a.accepted_at, v.title, v.body, v.published_at
    FROM contract_acceptances a JOIN contract_versions v ON v.id = a.contract_version_id
    WHERE a.booking_reference = ?
    ORDER BY a.contract_id, a.version DESC
  `),
  insertAcceptance: db.prepare(`
    INSERT OR IGNORE INTO contract_acceptances
      (user_id, booking_reference, contract_id, contract_version_id, version, ip_address, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `),

  /* ---------- contracts: admins ---------- */
  adminContracts: db.prepare(`
    SELECT c.id, c.title, c.body, c.status, c.applies_to_all, c.updated_at,
           v.version, v.title AS v_title, v.body AS v_body, v.published_at,
           (SELECT COUNT(*) FROM contract_acceptances a WHERE a.contract_version_id = v.id) AS accepted_current,
           (SELECT COUNT(*) FROM contract_links l WHERE l.contract_id = c.id AND l.kind = 'tour') AS tour_links,
           (SELECT COUNT(*) FROM contract_links l WHERE l.contract_id = c.id AND l.kind = 'booking') AS booking_links
    FROM contracts c
    LEFT JOIN contract_versions v ON v.contract_id = c.id
     AND v.version = (SELECT MAX(version) FROM contract_versions WHERE contract_id = c.id)
    ORDER BY c.updated_at DESC, c.id DESC
  `),
  contractById: db.prepare("SELECT * FROM contracts WHERE id = ?"),
  insertContract: db.prepare(`
    INSERT INTO contracts (title, body, status, applies_to_all, created_by) VALUES (?, ?, ?, ?, ?)
  `),
  updateContract: db.prepare(`
    UPDATE contracts SET title = ?, body = ?, status = ?, applies_to_all = ?, updated_at = datetime('now')
    WHERE id = ?
  `),
  contractLinks: db.prepare("SELECT kind, target FROM contract_links WHERE contract_id = ? ORDER BY kind, target"),
  clearContractLinks: db.prepare("DELETE FROM contract_links WHERE contract_id = ?"),
  insertContractLink: db.prepare("INSERT OR IGNORE INTO contract_links (contract_id, kind, target) VALUES (?, ?, ?)"),
  contractVersions: db.prepare(`
    SELECT v.id, v.version, v.title, v.body, v.published_at, u.first_name, u.last_name,
           (SELECT COUNT(*) FROM contract_acceptances a WHERE a.contract_version_id = v.id) AS accepted
    FROM contract_versions v LEFT JOIN users u ON u.id = v.published_by
    WHERE v.contract_id = ? ORDER BY v.version DESC
  `),
  insertContractVersion: db.prepare(`
    INSERT INTO contract_versions (contract_id, version, title, body, published_by)
    VALUES (?, (SELECT COALESCE(MAX(version), 0) + 1 FROM contract_versions WHERE contract_id = ?), ?, ?, ?)
  `),
  contractAcceptances: db.prepare(`
    SELECT a.id, a.user_id, a.booking_reference, a.version, a.status, a.accepted_at,
           u.first_name, u.last_name, u.email
    FROM contract_acceptances a JOIN users u ON u.id = a.user_id
    WHERE a.contract_id = ? ORDER BY a.accepted_at DESC, a.id DESC
  `),

  /* ---------- payments (the booking site's table; admins accept them here) ---------- */
  // Payment records, newest first, with their booking and customer. status: '' for all.
  payments: db.prepare(`
    SELECT p.*, b.tour_id, b.slot_start, b.travelers, b.lead_name, b.total_cents, b.paid_cents,
           b.status AS booking_status, b.balance_due,
           b.email AS traveler_email, b.phone, b.birth_date, b.nationality, b.gender, b.passport_no, b.passport_expiry,
           EXISTS (SELECT 1 FROM passport_photos pp WHERE pp.booking_reference = b.reference) AS has_passport_photo,
           u.first_name, u.last_name, u.email,
           a.first_name AS admin_first, a.last_name AS admin_last
    FROM payments p
    JOIN bookings b ON b.reference = p.booking_reference
    JOIN users u ON u.id = p.user_id
    LEFT JOIN users a ON a.id = COALESCE(p.accepted_by, p.rejected_by)
    WHERE (:status = '' OR p.status = :status)
    ORDER BY p.created_at DESC, p.id DESC
  `),
  paymentCounts: db.prepare("SELECT status, COUNT(*) AS n, SUM(amount_cents) AS cents FROM payments GROUP BY status"),
  paymentById: db.prepare("SELECT * FROM payments WHERE id = ?"),
  bookingByRef: db.prepare("SELECT * FROM bookings WHERE reference = ?"),
  // The lead traveler's passport photo (admins only; the booking site never serves it).
  passportPhoto: db.prepare("SELECT mime, data FROM passport_photos WHERE booking_reference = ?"),
  // The status check makes a double click a no-op (changes = 0).
  acceptPayment: db.prepare(`
    UPDATE payments SET status = 'accepted', accepted_at = datetime('now'), accepted_by = ?
    WHERE id = ? AND status = 'pending'
  `),
  // Rejecting leaves the booking as it is; the customer pays again on the booking site.
  rejectPayment: db.prepare(`
    UPDATE payments SET status = 'rejected', rejected_at = datetime('now'), rejected_by = ?, rejection_note = ?
    WHERE id = ? AND status = 'pending'
  `),
  // Takes an accepted payment off the booking's balance.
  applyPayment: db.prepare(`
    UPDATE bookings
    SET paid_cents = MIN(total_cents, paid_cents + :amount),
        status = CASE WHEN paid_cents + :amount >= total_cents THEN 'paid' ELSE 'downpayment_paid' END
    WHERE reference = :ref
  `),
  // A balance payment also fills in the booking's balance receipt fields.
  markBalancePaid: db.prepare(`
    UPDATE bookings SET balance_paid_at = datetime('now'), balance_method = ?, balance_card_last4 = ? WHERE reference = ?
  `),

  /* ---------- destinations (the booking site's catalog_* tables) ---------- */
  catalogCountry: db.prepare("SELECT * FROM catalog_countries WHERE id = ?"),
  insertCatalogCountry: db.prepare(`
    INSERT INTO catalog_countries (id, name, region, blurb, tag, image_id, visible) VALUES (:id, :name, :region, :blurb, :tag, :imageId, :visible)
  `),
  updateCatalogCountry: db.prepare(`
    UPDATE catalog_countries SET name = :name, region = :region, blurb = :blurb, tag = :tag, image_id = :imageId,
      visible = :visible, updated_at = datetime('now') WHERE id = :id
  `),
  deleteCatalogCountry: db.prepare("DELETE FROM catalog_countries WHERE id = ?"),
  catalogTour: db.prepare("SELECT * FROM catalog_tours WHERE id = ?"),
  catalogToursIn: db.prepare("SELECT COUNT(*) AS n FROM catalog_tours WHERE country_id = ?"),
  insertCatalogTour: db.prepare(`
    INSERT INTO catalog_tours (id, country_id, city, price, nights, blurb, itinerary, image_id)
    VALUES (:id, :country, :city, :price, :nights, :blurb, :itinerary, :imageId)
  `),
  updateCatalogTour: db.prepare(`
    UPDATE catalog_tours SET city = :city, price = :price, nights = :nights, blurb = :blurb, itinerary = :itinerary,
      image_id = :imageId, updated_at = datetime('now') WHERE id = :id
  `),
  deleteCatalogTour: db.prepare("DELETE FROM catalog_tours WHERE id = ?"),
  clearCatalogSlots: db.prepare("DELETE FROM catalog_slots WHERE tour_id = ?"),
  insertCatalogSlot: db.prepare("INSERT INTO catalog_slots (tour_id, start, seats) VALUES (?, ?, ?)"),
  insertCatalogImage: db.prepare("INSERT INTO catalog_images (mime, data) VALUES (?, ?)"),
  // A photo no country or tour uses any more.
  deleteUnusedImage: db.prepare(`
    DELETE FROM catalog_images WHERE id = :id
      AND NOT EXISTS (SELECT 1 FROM catalog_countries WHERE image_id = :id)
      AND NOT EXISTS (SELECT 1 FROM catalog_tours WHERE image_id = :id)
  `),
  // Seats booked per departure, and bookings per tour (any status), so admins can't remove
  // dates or tours customers have booked.
  bookedSeats: db.prepare(`
    SELECT tour_id, slot_start, SUM(travelers) AS seats FROM bookings WHERE status != 'cancelled' GROUP BY tour_id, slot_start
  `),
  tourBookingCount: db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE tour_id = ?"),
  clearTourLinks: db.prepare("DELETE FROM contract_links WHERE kind = 'tour' AND target = ?"),

  /* ---------- FAQ (the booking site's faq_* tables) ---------- */
  faqTopics: db.prepare("SELECT * FROM faq_topics ORDER BY position, name"),
  faqTopic: db.prepare("SELECT * FROM faq_topics WHERE id = ?"),
  faqTopicByName: db.prepare("SELECT * FROM faq_topics WHERE name = ? COLLATE NOCASE"),
  insertFaqTopic: db.prepare(
    "INSERT INTO faq_topics (id, name, position) VALUES (:id, :name, (SELECT COALESCE(MAX(position), -1) + 1 FROM faq_topics))"
  ),
  renameFaqTopic: db.prepare("UPDATE faq_topics SET name = ? WHERE id = ?"),
  deleteFaqTopic: db.prepare("DELETE FROM faq_topics WHERE id = ?"),
  setFaqTopicPosition: db.prepare("UPDATE faq_topics SET position = ? WHERE id = ?"),
  faqItems: db.prepare("SELECT * FROM faq_items ORDER BY position, id"),
  faqItem: db.prepare("SELECT * FROM faq_items WHERE id = ?"),
  faqItemIdsIn: db.prepare("SELECT id FROM faq_items WHERE topic_id = ? ORDER BY position, id"),
  faqItemCountIn: db.prepare("SELECT COUNT(*) AS n FROM faq_items WHERE topic_id = ?"),
  insertFaqItem: db.prepare(`
    INSERT INTO faq_items (topic_id, question, answer, visible, position)
    VALUES (:topicId, :question, :answer, :visible, (SELECT COALESCE(MAX(position), -1) + 1 FROM faq_items WHERE topic_id = :topicId))
  `),
  updateFaqItem: db.prepare(`
    UPDATE faq_items SET topic_id = :topicId, question = :question, answer = :answer, visible = :visible, updated_at = datetime('now')
    WHERE id = :id
  `),
  // Moving a question to another topic puts it last there.
  moveFaqItemToEnd: db.prepare(
    "UPDATE faq_items SET position = (SELECT COALESCE(MAX(position), -1) + 1 FROM faq_items WHERE topic_id = :topicId AND id != :id) WHERE id = :id"
  ),
  setFaqItemPosition: db.prepare("UPDATE faq_items SET position = ? WHERE id = ?"),
  deleteFaqItem: db.prepare("DELETE FROM faq_items WHERE id = ?"),

  /* ---------- activity log ---------- */
  insertActivity: db.prepare(`
    INSERT INTO activity_log
      (role, action, user_id, user_name, user_email, details, contract_id, booking_reference, ip_address, user_agent)
    VALUES (:role, :action, :userId, :userName, :userEmail, :details, :contractId, :ref, :ip, :userAgent)
  `),
  // Newest first, one page at a time (before = the last id already shown, or 0 for the first page).
  // role / action / search are optional: pass '' to skip that filter.
  activityPage: db.prepare(`
    SELECT * FROM activity_log
    WHERE (:before = 0 OR id < :before)
      AND (:role = '' OR role = :role)
      AND (:action = '' OR action = :action)
      AND (:search = '' OR instr(lower(
            coalesce(user_name, '') || ' ' || coalesce(user_email, '') || ' ' ||
            coalesce(booking_reference, '') || ' ' || details || ' ' || coalesce(ip_address, '')
          ), :search) > 0)
    ORDER BY id DESC
    LIMIT :limit
  `),
  activityCounts: db.prepare("SELECT role, COUNT(*) AS n FROM activity_log GROUP BY role"),
};
