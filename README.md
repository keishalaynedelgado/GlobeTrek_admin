# GlobeTrek Admin

Contract management for the GlobeTrek booking site, kept in its own project, separate from the customer site (`../Travel_agency_booking`).

- **Contract Management** (`/`, admins only): write the travel contracts customers accept for their bookings, publish new versions, and see who has accepted.
- **Your Travel Contracts** (`/contract.html`, customers): customers read the contracts for their bookings and accept them.
- **Activity Log** (`/activity.html`, admins only): what customers and admins did in this app, newest first.

This app has its own server, but **no database of its own**. It opens the booking site's SQLite file, which holds the accounts and bookings, and keeps its contract tables in that same file. Customers and admins log in with their booking-site accounts. Package names come from the booking site's `js/booking-data.js`.

## Requirements

- Node.js 22.13 or newer
- The booking site in `../Travel_agency_booking`, started at least once (so its database exists)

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

## Activity Log

Open **Activity** in the top bar. It lists, newest first:

- **Customers:** log ins, failed log ins, log outs, and each contract they accept (contract, version and booking).
- **Admins:** log ins, failed log ins, log outs, creating a contract, saving changes (what changed: title, terms, status, "applies to"), publishing a version, and admin access granted or removed with `npm run admin`.
- **Unknown accounts:** failed log ins with an email that has no account. This filter only appears once there is one.

Each entry shows the date and time, the person (name, email, customer ID), the action, details, and the IP address and browser. Filter by who, by action, or search by name, email, booking reference, contract title or IP. 50 entries load at a time; **Show older activity** loads more.

The log is append-only: the database refuses any change to, or deletion of, its entries (`activity_log` in `server/db.js`). Names and emails are copied in when each entry is written, so entries stay readable if an account changes later. Only this app's activity is logged; log ins on the booking site itself aren't.

## Project layout

```
index.html          Contract Management (admins)
activity.html       Activity Log (admins)
contract.html       Your Travel Contracts (customers)
login.html          Log in (admins, or customers coming from contract.html)
css/
  admin.css           Shared styles
  contract.css        Customer contract page
js/
  contracts.js        Contract Management page
  activity.js         Activity Log page
  contract.js         Customer contract page
  login.js            Log in
  api.js              API calls, current user, log out
  forms.js            Field error messages
  format.js           Dates
  contract-text.js    Formats contract text (headings, bullets, numbered lists)
server/
  api.js              /api routes: log in/out, customer contracts, admin contracts, activity log
  activity.js         Activity log: writing entries and reading them page by page
  contracts.js        Contract rules: who a contract covers, versions, acceptances
  db.js               Opens the booking site's database, adds the contract tables
  config.js           Where the booking site and its database are
  index.js            Production server
  make-admin.js       Grant / remove admin access
assets/             Logo and favicon
```
