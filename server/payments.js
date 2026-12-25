// Payment records: every payment customers make on the booking site (downpayment or full
// payment when booking, the balance later) arrives as 'pending'. Accepting one here takes it
// off the booking's balance (bookings.paid_cents), updates the booking's status, and posts a
// note to the customer's notification bell. Rejecting one sends the customer the admin's
// message instead; the booking stays as it was and they can pay again. Either is final.
// The payments table belongs to the booking site (Travel_agency_booking/server/db.js).
import { db, q } from "./db.js";
import { GENDERS, PASSPORT_VALID_MONTHS, addDays, addMonths, findCountry, findSlot, findTour } from "./config.js";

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
  const rows = q.payments.all({ status: ["pending", "accepted", "rejected"].includes(status) ? status : "" });

  // Pending amounts per booking, to show what the balance will be once they're accepted.
  const pendingByRef = new Map();
  for (const p of q.payments.all({ status: "pending" })) {
    pendingByRef.set(p.booking_reference, (pendingByRef.get(p.booking_reference) ?? 0) + p.amount_cents);
  }

  const counts = { pending: { count: 0, cents: 0 }, accepted: { count: 0, cents: 0 }, rejected: { count: 0, cents: 0 } };
  for (const c of q.paymentCounts.all()) counts[c.status] = { count: Number(c.n), cents: Number(c.cents ?? 0) };

  return {
    counts,
    payments: rows.map((p) => {
      const tour = findTour(p.tour_id);
      // The trip's last day, to check the passport is valid long enough after it.
      const tripEnd = findSlot(tour, p.slot_start)?.end ?? (tour ? addDays(p.slot_start, tour.nights) : p.slot_start);
      const validUntilNeeded = addMonths(tripEnd, PASSPORT_VALID_MONTHS);
      return {
        id: p.id,
        createdAt: iso(p.created_at),
        status: p.status,
        kind: p.kind,
        kindLabel: KIND[p.kind] ?? p.kind,
        amountCents: p.amount_cents,
        method: methodText(p.method, p.card_last4),
        acceptedAt: iso(p.accepted_at),
        rejectedAt: iso(p.rejected_at),
        rejectionNote: p.rejection_note,
        // who accepted or rejected it; null for payments recorded before payment review existed
        reviewedBy: (p.accepted_by ?? p.rejected_by)
          ? fullName(p.admin_first, p.admin_last) || `Admin #${p.accepted_by ?? p.rejected_by}`
          : null,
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
          end: tripEnd,
        },
        // The lead traveler, as entered when booking. Companions' passports are collected by the team.
        passport: {
          fullName: p.lead_name,
          email: p.traveler_email,
          phone: p.phone,
          birthDate: p.birth_date,
          nationality: p.nationality,
          gender: GENDERS[p.gender] ?? p.gender,
          number: p.passport_no,
          expiry: p.passport_expiry,
          validUntilNeeded,
          validLongEnough: p.passport_expiry >= validUntilNeeded,
          hasPhoto: Boolean(p.has_passport_photo),
          months: PASSPORT_VALID_MONTHS,
        },
      };
    }),
  };
}

export const MAX_NOTE = 500;

/** Runs fn in a write transaction; rolls back when it returns { error }. */
function inTransaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec(result.error ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Checks pending payment `id` can be reviewed. Returns { p, booking } or { status, error }. */
function pendingPayment(id) {
  const p = q.paymentById.get(id);
  if (!p) return { status: 404, error: "That payment no longer exists." };
  if (p.status !== "pending") return { status: 409, error: `This payment was already ${p.status}.` };
  const booking = q.bookingByRef.get(p.booking_reference);
  if (!booking) return { status: 404, error: "The booking for this payment no longer exists." };
  return { p, booking };
}

/**
 * Rejects pending payment `id` with `note`, the message the customer sees. The booking is
 * unchanged (its seats stay held); the customer is told why and can pay again.
 * Returns { payment, booking } or { status, error }.
 */
export function rejectPayment(id, admin, note) {
  const text = typeof note === "string" ? note.replace(/\s+/g, " ").trim() : "";
  if (text.length < 5) return { status: 422, error: "Write a message for the customer explaining why." };
  if (text.length > MAX_NOTE) return { status: 422, error: `Keep the message under ${MAX_NOTE} characters.` };

  return inTransaction(() => {
    const found = pendingPayment(id);
    if (found.error) return found;
    const { p, booking: b } = found;
    if (q.rejectPayment.run(admin.id, text, id).changes !== 1) return { status: 409, error: "This payment was already reviewed." };

    const city = findTour(b.tour_id)?.city ?? "your";
    const kind = p.kind === "balance" ? "balance payment" : p.kind === "full" ? "payment" : "downpayment";
    q.insertMessage.run(
      b.user_id, "system", "GlobeTrek Booking",
      `Payment not confirmed for ${b.reference}`,
      `We couldn't confirm your ${kind} of ${usd(p.amount_cents)} (${methodText(p.method, p.card_last4)}) for your ${city} trip. ` +
        `Message from our team: “${text}” ` +
        (b.status === "payment_pending" ? "Your seats are still held. " : "") +
        "You can pay again from the reminder in this bell. If you think this is a mistake, please contact us."
    );
    return {
      payment: { id, kind: p.kind, kindLabel: KIND[p.kind], amountCents: p.amount_cents, method: methodText(p.method, p.card_last4), note: text },
      booking: { reference: b.reference, customerId: b.user_id, balanceCents: b.total_cents - b.paid_cents, status: b.status },
    };
  });
}

/**
 * Accepts pending payment `id`: marks it accepted, takes it off the booking's balance and
 * tells the customer. Returns { payment, booking } or { status, error }.
 */
export const acceptPayment = (id, admin) => inTransaction(() => accept(id, admin));

function accept(id, admin) {
  const found = pendingPayment(id);
  if (found.error) return found;
  const { p, booking: before } = found;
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
