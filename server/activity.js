// Activity log: one row per thing a customer or admin did in this app.
// Rows are written by server/api.js (logins, acceptances, contract edits, payments) and
// server/make-admin.js (admin access changes), and shown on activity.html.
// Table and triggers (append-only) are in server/db.js.
import { q } from "./db.js";

/** Every action, with the label the Activity page shows. */
export const ACTIONS = {
  login: "Logged in",
  login_failed: "Failed log in",
  logout: "Logged out",
  contract_accepted: "Accepted a contract",
  contract_created: "Created a contract",
  draft_saved: "Saved changes",
  version_published: "Published a version",
  payment_accepted: "Accepted a payment",
  payment_rejected: "Rejected a payment",
  admin_granted: "Admin access granted",
  admin_removed: "Admin access removed",
};

const PAGE_SIZE = 50;
const iso = (sqlite) => (sqlite ? `${sqlite.replace(" ", "T")}Z` : null);
const nameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || null;

/**
 * Records one action. Never throws: a logging problem must not break the action itself.
 *   user     the account (a users row), or null for a failed log in with an unknown email
 *   action   a key of ACTIONS
 *   opts     { details, contractId, ref, email, ip, userAgent, role }
 */
export function logActivity(user, action, opts = {}) {
  try {
    q.insertActivity.run({
      role: opts.role ?? (user ? (user.is_admin ? "admin" : "customer") : "unknown"),
      action,
      userId: user?.id ?? null,
      userName: user ? nameOf(user) : null,
      userEmail: user?.email ?? opts.email ?? null,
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

/** One page of the log, newest first, for the admin Activity page. */
export function activityPage({ role = "", action = "", search = "", before = 0 } = {}) {
  const rows = q.activityPage.all({
    role: ["customer", "admin", "unknown"].includes(role) ? role : "",
    action: action in ACTIONS ? action : "",
    search: String(search).trim().toLowerCase().slice(0, 100),
    before: Number.isInteger(before) && before > 0 ? before : 0,
    limit: PAGE_SIZE + 1, // one extra row tells us whether there is a next page
  });
  const counts = { customer: 0, admin: 0, unknown: 0 };
  for (const c of q.activityCounts.all()) counts[c.role] = Number(c.n);

  return {
    entries: rows.slice(0, PAGE_SIZE).map((r) => ({
      id: r.id,
      at: iso(r.created_at),
      role: r.role,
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
    counts,
    actions: Object.entries(ACTIONS).map(([id, label]) => ({ id, label })),
  };
}
