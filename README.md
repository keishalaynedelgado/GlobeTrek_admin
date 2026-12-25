# GlobeTrek Admin

Contract management for the GlobeTrek booking site, kept in its own project, separate from the customer site (`../Travel_agency_booking`).

- **Contract Management** (`/`, admins only): write the travel contracts customers accept for their bookings, publish new versions, and see who has accepted.
- **Your Travel Contracts** (`/contract.html`, customers): customers read the contracts for their bookings and accept them.
- **Destinations** (`/destinations.html`, admins only): the countries the agency goes to, with a photo, and the cities in each: price, nights, itinerary, departure dates and seats. They show on the booking site straight away.
- **FAQ** (`/faq.html`, admins only): the questions and answers on the booking site's FAQ page, grouped by topic.
- **Payments** (`/payments.html`, admins only): payment records from the booking site. Accept a payment to take it off the booking's balance, or reject it with a message to the customer.
- **Admin Activity** (`/activity.html`, admins only): what admins did in this app, newest first.

This app has its own server, but **no database of its own**. It opens the booking site's SQLite file, which holds the accounts, bookings and payment records, and keeps its contract tables in that same file. Customers and admins log in with their booking-site accounts. Package names come from the booking site's built-in tours in `js/booking-data.js` plus the destinations added on the Destinations page.

## Requirements

- Node.js 22.13 or newer
- The booking site in `../Travel_agency_booking`, started at least once with its current version (so its database and tables exist). Until then this app stops with a message saying so.

## Getting started

```sh
npm install
npm run admin -- you@example.com   # once: give your booking-site account admin access
npm run dev                        # http://localhost:5174
```

Log in with your booking-site email and password. Only accounts with admin access can open Contract Management; any customer can open `/contract.html`.

Grant or remove admin access:

```sh
npm run admin -- you@example.com            # grant
npm run admin -- you@example.com --remove   # remove
```

The booking site doesn't need to be running for this app to work, only its database file. On the same address (for example both on `localhost`), someone logged in on one app is logged in on the other too. Both use the booking site's `gt_session` cookie and sessions table.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on port 5174, with the API. |
| `npm run build` | Builds the pages into `dist/`. |
| `npm run preview` | Serves the built `dist/` with the API on port 4174, for a last check. |
| `npm run serve` | Production server (`server/index.js`): serves `dist/` and the API on port 4000. Run `npm run build` first. |
| `npm run admin` | Grants or removes admin access. |

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `BOOKING_DIR` | `../Travel_agency_booking` | The booking site's folder (for its tour list and database). |
| `DB_PATH` | `<BOOKING_DIR>/data/globetrek.db` | The booking site's database. Use the same value the booking site uses. |
| `PORT` | `4000` | Port for `npm run serve`. |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy, so login rate limits use the visitor's IP address. |
| `VITE_BOOKING_SITE_URL` | `http://localhost:5173/` | Booking site address for the logo link on the customer page. Set it when running `npm run build`. |

## Using Contract Management

- **New Contract:** a title and the terms, as plain text. `# ` starts a heading, `- ` a bullet, `1. ` a numbered item, and a blank line starts a new paragraph.
- **Applies to:** *All bookings*, or chosen travel packages and/or specific booking references (e.g. `GT-ABC234`).
- **Status:** *Active* (customers see it), *Inactive* (hidden for now) or *Archived* (retired; filter by "Archived" to find it). Status and "applies to" take effect when you save.
- **Save Draft** keeps your edits without customers seeing them.
- **Preview & Publish** shows the contract exactly as customers will see it, then publishes it as the next version (v1, v2, …).
- **Versions** lists every published version. Press **View** to read one.
- **Acceptances** shows every booking the contract covers and whether that customer has accepted the latest version. It also lists every acceptance ever recorded: customer ID, booking reference, contract ID and version, status, and date and time.
- **Copy link** (in Acceptances) copies the customer's contract page, `/contract.html?ref=GT-…`. Send it to them by email or chat. On the booking site, `npm run message` can also post it to their notification bell.

### History is never overwritten

- Publishing always creates a new version. Earlier versions stay exactly as they were.
- Each acceptance also records the customer's IP address and browser.
- Customers who accepted an older version see "Updated: please review" and must accept again. Their earlier acceptance is kept, and they can still read the version they agreed to.
- If a contract is made inactive or archived, customers still see what they accepted under "Past agreements".
- The database refuses any change to, or deletion of, published versions and acceptance records (SQLite triggers in `server/db.js`).

When a customer accepts, a note also appears in their notification bell on the booking site.

## Destinations

Open **Destinations** in the top bar. The left list shows every country. The six that come with the booking site are marked **Built in**; the ones added here are marked **Added**.

**Add a country** with **+ New Country**. Everything is required except the photo label:

- **Country**: picked from a list of 212 countries and popular territories (A to Z; type the first letters to jump). Choosing one fills in its usual region. Countries already on the page, built-in or added, are greyed out (*South Korea* counts as the built-in *Korea*).
- **Region**: picked from a list of world regions, grouped by continent: a whole continent (*All of Asia*, shown as *Asia*) or a part of it (*Southeast Asia*). It shows as the red badge on the country's city cards. Both lists are in `js/regions.js`.
- **Card text**: the short line on the country's card on Tour Packages.
- **Photo**: used on the card, at the top of the country page and on cities without their own photo. JPEG, PNG or WebP. It's resized to 1600 pixels wide in the browser before upload. To change it, choose another; it can't be left empty.
- **Photo label** (optional): the red badge on the card, such as *New* or *Hot Deal*.
- **Show on the booking site**: untick to prepare a country before customers can see it. A visible country appears on Tour Packages once it has at least one city.

Save it, then **+ Add City**. For each city:

- **Price per person** in whole US dollars, and **Nights** (1–30). The trip is nights + 1 days.
- **Description** and **Itinerary** (one line per day).
- **Departure dates and seats**: one row per departure, with the date it leaves and how many seats are sold online (0 = sold out). The return date is worked out from the nights. **Booked** shows seats customers have taken, and those come off automatically. Online booking closes 7 days before departure.
- **Photo** (optional): without one the card uses the country photo.

Rules that protect existing bookings:

- A date with bookings can't be removed, and its seats can't go below what's booked.
- A city with bookings can't be deleted. Hide the country instead, or set its dates to 0 seats.
- A country can't be deleted while it has cities.
- Hiding a country takes it off the booking site and stops new bookings for it. Existing bookings, payments and contracts are unaffected.

Built-in countries and their cities can't be edited here (they're in the booking site's `js/booking-data.js`), but you can add new cities to them. Every save and delete is recorded in Admin Activity. Added cities can be chosen in a contract's **Applies to** list like any other package.

The data is stored in the booking site's database (`catalog_countries`, `catalog_tours`, `catalog_slots`, `catalog_images`).

## FAQ

Open **FAQ** in the top bar. It shows the booking site's FAQ page as topics (*Booking*, *Payment*, …), in page order, each with its questions. The first time the booking site starts with this version, it fills these in with the questions that used to be written into its `faq.html`. Changes show on the FAQ page straight away.

- **+ Add Question** (at the top, or in a topic): pick the topic, write the question (up to 200 characters) and the answer (up to 3,000). Leave a blank line in the answer to start a new paragraph. Untick **Show on the FAQ page** to save it as hidden; it's listed here with a *Hidden* badge.
- **Edit** a question to change it, move it to another topic (it goes last there), hide it, or delete it.
- **↑ ↓** move a question within its topic, or a topic up and down the page.
- **+ New Topic** adds a topic at the end. **Rename** changes its heading. A topic shows on the FAQ page once it has a shown question. Its link (for example `faq.html#payment`, shown under its name) stays the same when it's renamed, so the FAQ links in the booking site's footers keep working. A topic can only be deleted once it has no questions.
- **View FAQ page** opens the booking site's FAQ page (`VITE_BOOKING_SITE_URL`, default `http://localhost:5173/`).

Every change is recorded in Admin Activity. The questions are stored in the booking site's database (`faq_topics`, `faq_items`).

## Payments

Open **Payments** in the top bar. Every payment a customer makes on the booking site arrives here as **Pending**: the downpayment or full payment when they book, and the balance when they pay it later. It doesn't count towards the booking until you accept it.

- **Pending / Accepted / Rejected / All** filter the list. The cards at the top show the totals waiting for review, accepted and rejected.
- Each row shows when it was paid, the customer, the booking (trip, departure, travelers), the type and method, the amount, and the booking's balance now (and after any pending payments).
- **Accept** opens a summary with the balance before and after. Confirming it:
  - marks the payment accepted, with your name and the time;
  - takes the amount off the booking's balance (`paid_cents`). The booking becomes *downpayment paid* or, once nothing is left, *paid*;
  - posts "Payment confirmed" to the customer's notification bell. They can pay the balance once their downpayment is accepted;
  - adds an entry to Admin Activity.
- **Reject** asks for a message to the customer. Pick a common reason to fill it in, then edit it if needed, or write your own (5–500 characters):
  - *Payment not received:* "We haven't received this payment in our account yet. Please check with your bank or payment provider that it went through, then try paying again."
  - *Declined or reversed:* "Your bank or payment provider declined or reversed this payment. Please try again, or use a different card or payment method."
  - *Amount doesn't match:* "The amount we received doesn't match what's due on your booking. Please pay again using the exact amount shown."
  - *Couldn't match it to the booking:* "We couldn't match this payment to your booking. Please pay again, or send us your payment receipt so we can look into it."

  Rejecting leaves the booking and its balance unchanged, and its seats stay held. The customer gets "Payment not confirmed" with your message in their notification bell, plus a **Pay again** button. The balance page shows your message too. A rejected downpayment or full payment is paid again in the same amount; a rejected balance payment, as the balance. The new payment arrives here as Pending. The reasons are in `REASONS` in `js/payments.js`.
- **View passport** (under each customer) shows the lead traveler's passport: the details they entered when booking (full name, passport number, expiry date, date of birth and age, nationality, gender, email, phone) and the photo of their passport's photo page. Click the photo to open it full size. It also says whether the passport is valid for at least 6 months after the trip, and the row is flagged "expires too soon" when it isn't. The **Accept** dialog shows the same passport check, so you can compare the photo with the details before accepting. Bookings made before photos were asked for show "No passport photo". For groups, only the lead traveler's passport is collected online.
- Passport photos are only served to admins (`GET /api/admin/passport-photo?ref=`), never cached. Each admin's first look at a booking's passport photo in 30 minutes is recorded in Admin Activity. Search also finds payments by passport number.
- Accepted and rejected payments are final. The database refuses changes to them. Payments on cancelled bookings can't be accepted.

On the booking site, a customer whose payment is pending sees "Payment being confirmed" in their bell and on the balance page instead of a Pay button. Bookings made before payment records existed got accepted records for what they had already paid, shown as "Recorded before payment review".

## Admin Activity

Open **Activity** in the top bar. It lists what admins did, newest first: log ins, failed log ins and log outs; accepting or rejecting a payment (with the message); viewing a passport photo; saving or deleting a country or city; adding, changing, moving or deleting FAQ questions and topics; creating a contract, saving changes (what changed: title, terms, status, "applies to") and publishing a version; and admin access granted or removed with `npm run admin`.

Each entry shows the date and time, the admin (name, email, ID), the action, details, and the IP address and browser. Filter by action, or search by name, email, booking reference, contract title or IP. 50 entries load at a time; **Show older activity** loads more.

Customer activity isn't logged here: contract acceptances are on each contract's **Acceptances** tab, and payments on the **Payments** page.

The log is append-only: the database refuses any change to, or deletion of, its entries (`activity_log` in `server/db.js`). Names and emails are copied in when each entry is written, so entries stay readable if an account changes later. Customer entries written by an earlier version are kept in the database but not shown.

## Project layout

```
index.html          Contract Management (admins)
destinations.html   Destinations (admins)
faq.html            FAQ (admins)
payments.html       Payments (admins)
activity.html       Admin Activity (admins)
contract.html       Your Travel Contracts (customers)
login.html          Log in (admins, or customers coming from contract.html)
css/
  admin.css           Shared styles
  contract.css        Customer contract page
js/
  contracts.js        Contract Management page
  destinations.js     Destinations page (countries, cities, departures, photos)
  faq.js              FAQ page (topics and questions)
  regions.js          World regions and countries for the dropdowns (also checked by the server)
  payments.js         Payments page
  activity.js         Admin Activity page
  contract.js         Customer contract page
  login.js            Log in
  api.js              API calls, current user, log out
  forms.js            Field error messages
  format.js           Dates
  contract-text.js    Formats contract text (headings, bullets, numbered lists)
server/
  api.js              /api routes: log in/out, customer contracts, admin contracts, destinations, FAQ, payments, activity log
  destinations.js     Countries and cities added by admins: checks and saving
  faq.js              FAQ topics and questions: checks, saving and ordering
  payments.js         Payment records, accepting and rejecting them
  activity.js         Admin activity log: writing entries and reading them page by page
  contracts.js        Contract rules: who a contract covers, versions, acceptances
  db.js               Opens the booking site's database, adds the contract and activity tables
  config.js           Where the booking site and its database are
  index.js            Production server
  make-admin.js       Grant / remove admin access
assets/             Logo and favicon
```
