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
export const { TOURS, findCountry, findSlot, findTour } = await import(pathToFileURL(tourFile).href);
