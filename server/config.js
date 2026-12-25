// Where the booking site is. The admin app has no database of its own: it opens the booking
// site's SQLite file (accounts, bookings) and keeps its contract tables in that same file.
// It also reads the booking site's tour list, so package names always match.
//
//   BOOKING_DIR  the booking site's folder   (default: ../Travel_agency_booking)
//   DB_PATH      its database file            (default: <BOOKING_DIR>/data/globetrek.db)
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const BOOKING_DIR = resolve(process.env.BOOKING_DIR || join(root, "..", "Travel_agency_booking"));
export const DB_PATH = resolve(process.env.DB_PATH || join(BOOKING_DIR, "data", "globetrek.db"));

const tourFile = join(BOOKING_DIR, "js", "booking-data.js");
if (!existsSync(tourFile)) {
  throw new Error(`Can't find the booking site at ${BOOKING_DIR}. Set BOOKING_DIR to its folder.`);
}

// Countries and tours, straight from the booking site (Travel_agency_booking/js/booking-data.js).
// Destinations added on the Destinations page are added to these on every request
// (catalog.refresh in server/api.js), so they always match the booking site.
export const { COUNTRIES, TOURS, findCountry, findSlot, findTour, addDays, addMonths, GENDERS, PASSPORT_VALID_MONTHS } = await import(
  pathToFileURL(tourFile).href
);

// The booking site's reader for added destinations (Travel_agency_booking/server/catalog.js).
const catalogFile = join(BOOKING_DIR, "server", "catalog.js");
if (!existsSync(catalogFile)) {
  throw new Error(`${catalogFile} is missing. Update the booking site (it adds destinations support), then restart this app.`);
}
export const catalog = await import(pathToFileURL(catalogFile).href);
