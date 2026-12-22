// Destinations: countries the agency goes to, the cities (tours) in each, their departure
// dates and seats, nights, price and photos. Built-in ones live in the booking site's code
// (Travel_agency_booking/js/booking-data.js) and are read-only here. Countries and cities
// added here are stored in the booking site's database (catalog_* tables) and show on the
// booking site at once. A new city can also be added to a built-in country.
import { db, q } from "./db.js";
import { COUNTRIES, TOURS, catalog, findCountry, findTour } from "./config.js";
import { COUNTRY_NAMES, REGIONS, countryKey } from "../js/regions.js";

const LIMITS = { name: 60, region: 40, blurb: 300, tag: 20, itineraryLines: 31, itineraryLine: 300, slots: 60, seats: 500, price: 100_000, nights: 30 };
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const BODY_LIMIT = 6_000_000; // a photo, sent base64

const str = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const isISODate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** "Hội An & Đà Nẵng" → "hoi-an-da-nang" */
const slug = (s) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** A free id: base, base-2, base-3… (taken(id) says whether one is in use). */
function freeId(base, taken) {
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    if (!taken(id)) return id;
  }
}

function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec(result?.error ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/* ---------- photos ---------- */
/**
 * A photo from the form: undefined = keep the current one, null = remove it,
 * "data:image/jpeg;base64,…" = a new one. Returns { keep } | { id } | { error }.
 */
function readImage(value) {
  if (value === undefined) return { keep: true };
  if (value === null || value === "") return { id: null };
  const m = typeof value === "string" && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return { error: "Use a JPEG, PNG or WebP photo." };
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > MAX_IMAGE_BYTES) return { error: "The photo is too large (max 3 MB)." };
  return { id: Number(q.insertCatalogImage.run(m[1], bytes).lastInsertRowid) };
}

/* ---------- list ---------- */
/** Every country, built-in and added, with its cities, dates and seats booked. */
export function destinationList() {
  const booked = new Map();
  for (const b of q.bookedSeats.all()) booked.set(`${b.tour_id}|${b.slot_start}`, Number(b.seats));
  const added = new Map(catalog.readCatalog(db).countries.map((c) => [c.id, c]));

  const countries = Object.values(COUNTRIES).map((c) => ({
    id: c.id,
    name: c.name,
    region: c.region,
    blurb: c.blurb ?? "",
    tag: c.tag ?? "",
    image: c.builtIn ? null : added.get(c.id)?.image ?? null, // built-in photos are files of the booking site
    visible: c.builtIn ? true : added.get(c.id)?.visible ?? true,
    builtIn: Boolean(c.builtIn),
    tours: Object.values(TOURS)
      .filter((t) => t.country === c.id)
      .map((t) => ({
        id: t.id,
        city: t.city,
        price: t.price,
        nights: t.nights,
        blurb: t.blurb ?? "",
        itinerary: t.itinerary ?? [],
        image: t.builtIn ? null : t.photo ?? null,
        builtIn: Boolean(t.builtIn),
        bookings: Number(q.tourBookingCount.get(t.id).n),
        slots: t.slots.map((s) => ({ start: s.start, end: s.end, seats: s.seats, booked: booked.get(`${t.id}|${s.start}`) ?? 0 })),
      })),
  }));
  // Added countries first (newest last), then the built-in ones.
  countries.sort((a, b) => Number(a.builtIn) - Number(b.builtIn));
  return { countries };
}

/* ---------- countries ---------- */
/** Creates (no id) or updates an added country. Returns { id, created } or { status, error, errors }. */
export function saveCountry(body) {
  const errors = {};
  const name = str(body.name);
  const region = str(body.region);
  const blurb = str(body.blurb);
  const tag = str(body.tag);
  if (!blurb) errors.blurb = "Enter the card text customers see on Tour Packages.";
  else if (blurb.length > LIMITS.blurb) errors.blurb = `Keep the card text under ${LIMITS.blurb} characters.`;
  if (tag.length > LIMITS.tag) errors.tag = `Keep the label under ${LIMITS.tag} characters.`;

  const existing = body.id ? q.catalogCountry.get(String(body.id)) : null;
  if (body.id && !existing) {
    return findCountry(body.id)?.builtIn
      ? { status: 403, error: "Built-in countries are edited in the booking site's code (js/booking-data.js)." }
      : { status: 404, error: "That country no longer exists." };
  }
  // A country from the list, or the name it already has (saved before the list existed).
  if (!name) errors.name = "Choose a country.";
  else if (!COUNTRY_NAMES.includes(name) && name !== existing?.name) errors.name = "Choose a country from the list.";
  else if (name.length > LIMITS.name) errors.name = `Keep the name under ${LIMITS.name} characters.`;
  // A region from the list, or the one the country already has (saved before the list existed).
  if (!region) errors.region = "Choose a region.";
  else if (!REGIONS.includes(region) && region !== existing?.region) errors.region = "Choose a region from the list.";
  else if (region.length > LIMITS.region) errors.region = `Keep the region under ${LIMITS.region} characters.`;
  const sameName = Object.values(COUNTRIES).find((c) => countryKey(c.name) === countryKey(name) && c.id !== existing?.id);
  if (sameName && !errors.name) errors.name = `${sameName.name} is already on the list.`;
  // A photo is required: a new one, or the one the country already has.
  const keepsPhoto = body.image === undefined && existing?.image_id;
  if (!keepsPhoto && (body.image === undefined || body.image === null || body.image === "")) errors.image = "Add a photo of the country.";
  if (Object.keys(errors).length) return { status: 422, error: "Please fix the highlighted fields.", errors };

  return transaction(() => {
    const img = readImage(body.image);
    if (img.error) return { status: 422, error: img.error, errors: { image: img.error } };
    const imageId = img.keep ? existing?.image_id ?? null : img.id;
    const row = { name, region, blurb, tag, imageId, visible: body.visible === false ? 0 : 1 };

    let id = existing?.id;
    if (existing) q.updateCatalogCountry.run({ ...row, id });
    else {
      id = freeId(slug(name) || "country", (x) => Boolean(findCountry(x)) || Boolean(q.catalogCountry.get(x)));
      q.insertCatalogCountry.run({ ...row, id });
    }
    if (existing?.image_id && existing.image_id !== imageId) q.deleteUnusedImage.run({ id: existing.image_id });
    return { id, created: !existing, name };
  });
}

/** Deletes an added country that has no cities left. */
export function deleteCountry(id) {
  const c = q.catalogCountry.get(String(id));
  if (!c) return findCountry(id)?.builtIn ? { status: 403, error: "Built-in countries can't be deleted here." } : { status: 404, error: "That country no longer exists." };
  if (q.catalogToursIn.get(c.id).n) return { status: 409, error: `Delete ${c.name}'s cities first.` };
  return transaction(() => {
    q.deleteCatalogCountry.run(c.id);
    if (c.image_id) q.deleteUnusedImage.run({ id: c.image_id });
    return { id: c.id, name: c.name };
  });
}

/* ---------- cities (tours) ---------- */
/** Creates (no id) or updates an added city, with its departure dates. Returns { id, created } or { status, error, errors }. */
export function saveTour(body) {
  const errors = {};
  const existing = body.id ? q.catalogTour.get(String(body.id)) : null;
  if (body.id && !existing) {
    return findTour(body.id)?.builtIn
      ? { status: 403, error: "Built-in cities are edited in the booking site's code (js/booking-data.js)." }
      : { status: 404, error: "That city no longer exists." };
  }
  const countryId = existing?.country_id ?? String(body.country ?? "");
  const country = findCountry(countryId);
  if (!country) return { status: 404, error: "That country no longer exists." };

  const city = str(body.city);
  const price = Number(body.price);
  const nights = Number(body.nights);
  const blurb = str(body.blurb);
  const itinerary = (typeof body.itinerary === "string" ? body.itinerary : "")
    .split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);

  if (city.length < 2) errors.city = "Enter the city's name.";
  else if (city.length > LIMITS.name) errors.city = `Keep the name under ${LIMITS.name} characters.`;
  else {
    const same = Object.values(TOURS).find((t) => t.country === country.id && t.city.toLowerCase() === city.toLowerCase() && t.id !== existing?.id);
    if (same) errors.city = `${same.city} is already a city in ${country.name}.`;
  }
  if (!Number.isInteger(price) || price < 1 || price > LIMITS.price) errors.price = "Enter the price per person in whole US dollars.";
  if (!Number.isInteger(nights) || nights < 1 || nights > LIMITS.nights) errors.nights = `Enter 1 to ${LIMITS.nights} nights.`;
  if (blurb.length > LIMITS.blurb) errors.blurb = `Keep the description under ${LIMITS.blurb} characters.`;
  if (itinerary.length > LIMITS.itineraryLines) errors.itinerary = `Keep the itinerary to ${LIMITS.itineraryLines} days.`;
  else if (itinerary.some((l) => l.length > LIMITS.itineraryLine)) errors.itinerary = `Keep each day under ${LIMITS.itineraryLine} characters.`;

  // Departure dates
  const rows = Array.isArray(body.slots) ? body.slots : [];
  const slots = [];
  const seen = new Set();
  for (const r of rows) {
    const start = typeof r?.start === "string" ? r.start.trim() : "";
    const seats = Number(r?.seats);
    if (!isISODate(start)) { errors.slots = "Enter a date for every departure (or remove the empty row)."; break; }
    if (seen.has(start)) { errors.slots = `${start} is listed twice.`; break; }
    if (!Number.isInteger(seats) || seats < 0 || seats > LIMITS.seats) { errors.slots = `Enter 0 to ${LIMITS.seats} seats for ${start}.`; break; }
    seen.add(start);
    slots.push({ start, seats });
  }
  if (!errors.slots && slots.length > LIMITS.slots) errors.slots = `Add at most ${LIMITS.slots} dates.`;

  // Dates customers have booked can't be removed or offer fewer seats than are booked.
  if (existing && !errors.slots) {
    const booked = q.bookedSeats.all().filter((b) => b.tour_id === existing.id);
    for (const b of booked) {
      const s = slots.find((x) => x.start === b.slot_start);
      if (!s) { errors.slots = `${b.slot_start} has bookings (${b.seats} seats), so it can't be removed.`; break; }
      if (s.seats < b.seats) { errors.slots = `${b.slot_start} already has ${b.seats} seats booked: offer at least that many.`; break; }
    }
  }
  if (Object.keys(errors).length) return { status: 422, error: "Please fix the highlighted fields.", errors };

  return transaction(() => {
    const img = readImage(body.image);
    if (img.error) return { status: 422, error: img.error, errors: { image: img.error } };
    const imageId = img.keep ? existing?.image_id ?? null : img.id;
    const row = { city, price, nights, blurb, itinerary: itinerary.join("\n"), imageId };

    let id = existing?.id;
    if (existing) q.updateCatalogTour.run({ ...row, id });
    else {
      // Not an id any tour or booking uses, so old bookings never attach to a new city.
      id = freeId(slug(city) || "tour", (x) => Boolean(findTour(x)) || Boolean(q.catalogTour.get(x)) || q.tourBookingCount.get(x).n > 0);
      q.insertCatalogTour.run({ ...row, id, country: country.id });
    }
    q.clearCatalogSlots.run(id);
    for (const s of slots) q.insertCatalogSlot.run(id, s.start, s.seats);
    if (existing?.image_id && existing.image_id !== imageId) q.deleteUnusedImage.run({ id: existing.image_id });
    return { id, created: !existing, city, countryName: country.name, dates: slots.length };
  });
}

/** Deletes an added city that nobody has booked. */
export function deleteTour(id) {
  const t = q.catalogTour.get(String(id));
  if (!t) return findTour(id)?.builtIn ? { status: 403, error: "Built-in cities can't be deleted here." } : { status: 404, error: "That city no longer exists." };
  const n = q.tourBookingCount.get(t.id).n;
  if (n) return { status: 409, error: `${t.city} has ${n} booking${n === 1 ? "" : "s"}, so it can't be deleted. Set its dates to 0 seats to stop new bookings.` };
  return transaction(() => {
    q.deleteCatalogTour.run(t.id); // its dates go with it
    q.clearTourLinks.run(t.id); // and contracts stop listing it
    if (t.image_id) q.deleteUnusedImage.run({ id: t.image_id });
    return { id: t.id, city: t.city, countryName: findCountry(t.country_id)?.name ?? t.country_id };
  });
}
