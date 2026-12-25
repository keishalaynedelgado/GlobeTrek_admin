// Admin activity log: one row per thing an admin did in this app.
// Rows are written by server/api.js (log ins, contract edits, payment decisions) and
// server/make-admin.js (admin access changes), and shown on activity.html.
// Customer activity isn't logged: contract acceptances are on each contract's Acceptances tab
// and payments on the Payments page. Rows with role 'customer' or 'unknown' were written by an
// earlier version; the log is append-only (server/db.js), so they stay but aren't shown.
import { q } from "./db.js";

/** Every action, with the label the Activity page shows. */
export const ACTIONS = {
  login: "Logged in",
  login_failed: "Failed log in",
  logout: "Logged out",
  contract_created: "Created a contract",
  draft_saved: "Saved changes",
  version_published: "Published a version",
  payment_accepted: "Accepted a payment",
  payment_rejected: "Rejected a payment",
  passport_viewed: "Viewed a passport photo",
  country_saved: "Saved a country",
  country_deleted: "Deleted a country",
  tour_saved: "Saved a city",
  tour_deleted: "Deleted a city",
  faq_saved: "Saved an FAQ question",
  faq_deleted: "Deleted an FAQ question",
  faq_topic_saved: "Saved an FAQ topic",
  faq_topic_deleted: "Deleted an FAQ topic",
  faq_reordered: "Reordered the FAQ",
  admin_granted: "Admin access granted",
  admin_removed: "Admin access removed",
};

const PAGE_SIZE = 50;
const iso = (sqlite) => (sqlite ? `${sqlite.replace(" ", "T")}Z` : null);
const nameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || null;

/**
 * Records one action. Never throws: a logging problem must not break the action itself.
 *   user     the admin's account (a users row)
 *   action   a key of ACTIONS
 *   opts     { details, contractId, ref, ip, userAgent }
 */
export function logActivity(user, action, opts = {}) {
  try {
    q.insertActivity.run({
      role: "admin",
      action,
      userId: user.id,
      userName: nameOf(user),
      userEmail: user.email,
      details: String(opts.details ?? "").slice(0, 1000),
      contractId: opts.contractId ?? null,
      ref: opts.ref ?? null,
      ip: opts.ip ? String(opts.ip).slice(0, 64) : null,
      userAgent: opts.userAgent ? String(opts.userAgent).slice(0, 300) : null,
    });
  } catch (err) {
    console.error("[activity log]", err);
  }
}

/** One page of the log (admin entries only), newest first, for the Activity page. */
export function activityPage({ action = "", search = "", before = 0 } = {}) {
  const rows = q.activityPage.all({
    role: "admin",
    action: action in ACTIONS ? action : "",
    search: String(search).trim().toLowerCase().slice(0, 100),
    before: Number.isInteger(before) && before > 0 ? before : 0,
    limit: PAGE_SIZE + 1, // one extra row tells us whether there is a next page
  });
  const total = Number(q.activityCounts.all().find((c) => c.role === "admin")?.n ?? 0);

  return {
    entries: rows.slice(0, PAGE_SIZE).map((r) => ({
      id: r.id,
      at: iso(r.created_at),
      action: r.action,
      actionLabel: ACTIONS[r.action] ?? r.action,
      userId: r.user_id,
      name: r.user_name,
      email: r.user_email,
      details: r.details,
      contractId: r.contract_id,
      reference: r.booking_reference,
      ip: r.ip_address,
      userAgent: r.user_agent,
    })),
    hasMore: rows.length > PAGE_SIZE,
    total,
    actions: Object.entries(ACTIONS).map(([id, label]) => ({ id, label })),
  };
}
