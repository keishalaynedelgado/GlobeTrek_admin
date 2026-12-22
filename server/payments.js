// Payment records: every payment customers make on the booking site (downpayment or full
// payment when booking, the balance later) arrives as 'pending'. Accepting one here takes it
// off the booking's balance (bookings.paid_cents), updates the booking's status, and posts a
// note to the customer's notification bell. Accepted payments can't be changed afterwards.
// The payments table belongs to the booking site (Travel_agency_booking/server/db.js).
import { db, q } from "./db.js";
import { findCountry, findTour } from "./config.js";

const KIND = { downpayment: "Downpayment", full: "Full payment", balance: "Balance" };
const iso = (sqlite) => (sqlite ? `${sqlite.replace(" ", "T")}Z` : null);
const usd = (cents) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
/** "2027-05-09" → "May 9, 2027" */
const longDate = (d) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const fullName = (first, last) => [first, last].filter(Boolean).join(" ").trim();

/** "Card ending 4242", "PayPal" or "Alipay". */
export const methodText = (method, last4) =>
  method === "card" ? `Card${last4 ? ` ending ${last4}` : ""}` : method === "paypal" ? "PayPal" : method === "alipay" ? "Alipay" : method;

/** Payment records for the admin Payments page. status: 'pending', 'accepted' or '' for all. */
export function paymentList(status = "") {
  const rows = q.payments.all({ status: ["pending", "accepted"].includes(status) ? status : "" });

  // Pending amounts per booking, to show what the balance will be once they're accepted.
  const pendingByRef = new Map();
  for (const p of q.payments.all({ status: "pending" })) {
    pendingByRef.set(p.booking_reference, (pendingByRef.get(p.booking_reference) ?? 0) + p.amount_cents);
  }

  const counts = { pending: { count: 0, cents: 0 }, accepted: { count: 0, cents: 0 } };
  for (const c of q.paymentCounts.all()) counts[c.status] = { count: Number(c.n), cents: Number(c.cents ?? 0) };

  return {
    counts,
    payments: rows.map((p) => {
      const tour = findTour(p.tour_id);
      return {
        id: p.id,
        createdAt: iso(p.created_at),
        status: p.status,
        kind: p.kind,
        kindLabel: KIND[p.kind] ?? p.kind,
        amountCents: p.amount_cents,
        method: methodText(p.method, p.card_last4),
        acceptedAt: iso(p.accepted_at),
        // null for payments recorded before payment review existed
        acceptedBy: p.accepted_by ? fullName(p.admin_first, p.admin_last) || `Admin #${p.accepted_by}` : null,
        customerId: p.user_id,
        customer: fullName(p.first_name, p.last_name),
        email: p.email,
        booking: {
          reference: p.booking_reference,
          city: tour?.city ?? p.tour_id,
          countryName: (tour && findCountry(tour.country)?.name) || "",
          start: p.slot_start,
          travelers: p.travelers,
          leadName: p.lead_name,
          status: p.booking_status,
          totalCents: p.total_cents,
          paidCents: p.paid_cents,
          balanceCents: p.total_cents - p.paid_cents,
          pendingCents: pendingByRef.get(p.booking_reference) ?? 0,
          balanceDue: p.balance_due,
        },
      };
    }),
  };
}

/**
 * Accepts pending payment `id`: marks it accepted, takes it off the booking's balance and
 * tells the customer. Returns { payment, booking } or { status, error }.
 */
export function acceptPayment(id, admin) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = accept(id, admin);
    db.exec(result.error ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function accept(id, admin) {
  const p = q.paymentById.get(id);
  if (!p) return { status: 404, error: "That payment no longer exists." };
  if (p.status !== "pending") return { status: 409, error: "This payment was already accepted." };
  const before = q.bookingByRef.get(p.booking_reference);
  if (!before) return { status: 404, error: "The booking for this payment no longer exists." };
  if (before.status === "cancelled") return { status: 409, error: `Booking ${before.reference} is cancelled, so this payment can't be applied to it.` };

  if (q.acceptPayment.run(admin.id, id).changes !== 1) return { status: 409, error: "This payment was already accepted." };
  q.applyPayment.run({ amount: p.amount_cents, ref: p.booking_reference });
  if (p.kind === "balance") q.markBalancePaid.run(p.method, p.card_last4, p.booking_reference);
  const b = q.bookingByRef.get(p.booking_reference);

  const left = b.total_cents - b.paid_cents;
  const city = findTour(b.tour_id)?.city ?? "your";
  q.insertMessage.run(
    b.user_id, "system", "GlobeTrek Booking",
    `Payment confirmed for ${b.reference}`,
    left > 0
      ? `We've confirmed your payment of ${usd(p.amount_cents)} for your ${city} trip. ` +
          `The remaining ${usd(left)} is due ${b.balance_due ? `by ${longDate(b.balance_due)}` : "before departure"}. You can pay it from this bell.`
      : `We've confirmed your payment of ${usd(p.amount_cents)}. Your ${city} trip is now fully paid. See you on ${longDate(b.slot_start)}!`
  );

  return {
    payment: { id, kind: p.kind, kindLabel: KIND[p.kind], amountCents: p.amount_cents, method: methodText(p.method, p.card_last4) },
    booking: {
      reference: b.reference,
      customerId: b.user_id,
      balanceBeforeCents: before.total_cents - before.paid_cents,
      balanceCents: left,
      status: b.status,
    },
  };
}
