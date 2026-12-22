// Destinations (destinations.html): add countries and the cities in them, with price, nights,
// itinerary, departure dates, seats and photos. Built-in ones are shown read-only.
// Data: GET /api/admin/destinations and the POST routes beside it (server/destinations.js).
import { api, currentUser, goToLogin, showAdminBar } from "./api.js";
import { fieldError, showErrors, wireFieldErrors } from "./forms.js";
import { COUNTRY_NAMES, REGION_GROUPS, REGIONS, countryKey, regionOf } from "./regions.js";

const $ = (id) => document.getElementById(id);
const messageBox = $("dest-message");
const layout = $("dest-layout");
const newBtn = $("new-country");
const listEl = $("country-list");
const heading = $("country-title");
const stateLine = $("country-state");
const flash = $("flash");
const countryForm = $("country-form");
const cf = countryForm.elements;
const builtinNote = $("builtin-note");
const citiesBox = $("cities");
const cityList = $("city-list");
const dlg = $("city-dialog");
const cityForm = $("city-form");
const tf = cityForm.elements;
const slotRows = $("slot-rows");

let countries = [];
let current = null; // the open country, or null for a new one
let editingTour = null; // the city in the dialog, or null for a new one
let busy = false;
let dirty = false;

/* ---------- helpers ---------- */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
const usd = (n) => `$${n.toLocaleString("en-US")}`;
const plural = (n, word) => `${n} ${n === 1 ? word : word === "city" ? "cities" : `${word}s`}`;
const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const addDays = (iso, days) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const today = () => new Date().toISOString().slice(0, 10);

function showMessage(title, text) {
  layout.hidden = true;
  newBtn.hidden = true;
  messageBox.hidden = false;
  messageBox.replaceChildren(el("h2", null, title), el("p", null, text));
}

let flashTimer = 0;
function say(text) {
  flash.textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (flash.textContent = ""), 8000);
}

const formError = (form, msg) => (form.querySelector('[data-error="form"]').textContent = msg || "");
const confirmDiscard = () => !dirty || confirm("You have unsaved changes to this country. Discard them?");

/* ---------- photos: resized in the browser, sent as a data URL ---------- */
/** Wires a .photo-pick box. Returns { value(), set(url) }: value() is undefined (keep), null (remove) or a data URL. */
function photoPicker(box, onChange) {
  const img = box.querySelector("img");
  const input = box.querySelector('input[type="file"]');
  const remove = box.querySelector("[data-photo-remove]");
  const title = box.querySelector("[data-photo-title]");
  const choose = box.querySelector("[data-photo-choose]");
  let value;

  const show = (src, fresh = false) => {
    img.hidden = !src;
    if (src) img.src = src;
    else img.removeAttribute("src");
    box.classList.toggle("has-photo", Boolean(src));
    if (remove) remove.hidden = !src;
    choose.textContent = src ? "Change photo" : "Choose photo";
    title.textContent = !src ? "Drag a photo here, or choose one" : fresh ? "New photo, saved when you save" : "Current photo";
  };

  const take = async (file) => {
    if (!file) return;
    box.classList.add("is-busy");
    try {
      value = await shrink(file);
      show(value, true);
      onChange?.("");
    } catch (err) {
      onChange?.(err.message);
    } finally {
      box.classList.remove("is-busy");
    }
  };

  input.addEventListener("change", async () => {
    await take(input.files[0]);
    input.value = "";
  });

  // Drag and drop a photo onto the box.
  let depth = 0;
  box.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    depth++;
    box.classList.add("is-dragging");
  });
  box.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
  box.addEventListener("dragleave", () => {
    if (--depth <= 0) { depth = 0; box.classList.remove("is-dragging"); }
  });
  box.addEventListener("drop", (e) => {
    e.preventDefault();
    depth = 0;
    box.classList.remove("is-dragging");
    take(e.dataTransfer.files[0]);
  });
  remove?.addEventListener("click", () => {
    value = null;
    show(null);
    onChange?.("");
  });

  return {
    value: () => value,
    /** Whether a photo is showing (the saved one or a new one). */
    has: () => !img.hidden,
    set(url) {
      value = undefined;
      input.value = "";
      show(url);
    },
  };
}

async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Use a JPEG, PNG or WebP photo.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

const countryPhoto = photoPicker(countryForm.querySelector('[data-photo="country"]'), (msg) => {
  dirty = true;
  fieldError(countryForm, "image", msg);
});
const cityPhoto = photoPicker(cityForm.querySelector('[data-photo="city"]'), (msg) => fieldError(cityForm, "image", msg));

/* ---------- country list ---------- */
const seatsLeft = (t) => t.slots.reduce((n, s) => n + (s.start > today() ? Math.max(0, s.seats - s.booked) : 0), 0);

function renderList() {
  listEl.replaceChildren();
  for (const c of countries) {
    const li = el("li");
    const btn = el("button", "item");
    btn.type = "button";
    if (current?.id === c.id) btn.setAttribute("aria-current", "true");
    const top = el("span", "item-top");
    top.append(
      el("strong", null, c.name),
      c.builtIn ? el("span", "pill pill--archived", "Built in") : !c.visible ? el("span", "pill pill--pending", "Hidden") : el("span", "pill pill--accepted", "Added")
    );
    const cities = c.tours.map((t) => t.city);
    btn.append(top, el("span", "item-meta", cities.length ? `${plural(cities.length, "city")}: ${cities.join(", ")}` : "No cities yet"));
    btn.addEventListener("click", () => {
      if (current?.id === c.id || !confirmDiscard()) return;
      openCountry(c.id);
    });
    li.append(btn);
    listEl.append(li);
  }
}

/* ---------- region dropdown ---------- */
for (const { continent, regions } of REGION_GROUPS) {
  const group = document.createElement("optgroup");
  group.label = continent;
  for (const r of regions) group.append(new Option(r === continent ? `All of ${r}` : r, r));
  cf.region.append(group);
}

/** Selects a value in a dropdown, adding it first if it isn't in the list (saved before the list existed). */
function selectValue(select, value, known) {
  select.querySelector("[data-legacy]")?.remove();
  if (value && !known.includes(value)) {
    const opt = new Option(value, value);
    opt.dataset.legacy = "";
    select.options[0].after(opt);
  }
  select.value = value;
}
const setRegion = (value) => selectValue(cf.region, value, REGIONS);

/* ---------- country dropdown ---------- */
for (const name of COUNTRY_NAMES) cf.name.append(new Option(name, name));

/** Selects the country, and marks the ones already on the list (other than this one). */
function setCountry(value) {
  const taken = new Map(countries.filter((c) => c.id !== current?.id).map((c) => [countryKey(c.name), c]));
  for (const opt of cf.name.querySelectorAll("option:not([data-legacy])")) {
    if (!opt.value) continue;
    const other = taken.get(countryKey(opt.value));
    opt.disabled = Boolean(other);
    opt.text = other ? `${opt.value} (${other.builtIn ? "built in" : "already added"})` : opt.value;
  }
  selectValue(cf.name, value, COUNTRY_NAMES);
}

// Choosing a country fills in its usual region.
cf.name.addEventListener("change", () => {
  const region = regionOf(cf.name.value);
  if (region) {
    setRegion(region);
    fieldError(countryForm, "region", "");
  }
});

/* ---------- country editor ---------- */
function fillCountry(c) {
  setCountry(c?.name ?? "");
  setRegion(c?.region ?? "");
  cf.blurb.value = c?.blurb ?? "";
  cf.tag.value = c?.tag ?? "";
  cf.visible.checked = c?.visible ?? true;
  countryPhoto.set(c?.image ?? null);
  showErrors(countryForm, {});
  formError(countryForm, "");
  dirty = false;
}

function renderCountry() {
  const c = current;
  heading.textContent = c ? c.name : "New country";
  stateLine.textContent = !c
    ? "Not saved yet. Save the country, then add its cities."
    : c.builtIn
      ? `Built in · ${plural(c.tours.length, "city")}`
      : `${c.visible ? "Shown on the booking site" : "Hidden from the booking site"} · ${plural(c.tours.length, "city")}` +
        (c.visible && !c.tours.length ? " · add a city so it appears on Tour Packages" : "");
  builtinNote.hidden = !c?.builtIn;
  countryForm.hidden = Boolean(c?.builtIn);
  $("delete-country").hidden = !c || c.builtIn;
  citiesBox.hidden = !c;
  if (c) renderCities();
  renderList();
}

function renderCities() {
  cityList.replaceChildren();
  if (!current.tours.length) {
    cityList.append(el("li", "items-empty", "No cities yet. Add the first one."));
    return;
  }
  for (const t of current.tours) {
    const li = el("li", "city");
    const text = el("div");
    const upcoming = t.slots.filter((s) => s.start > today());
    text.append(
      el("strong", null, t.city),
      el("span", null, `${usd(t.price)} / person · ${t.nights + 1} days / ${plural(t.nights, "night")}`),
      el(
        "span",
        null,
        upcoming.length
          ? `${plural(upcoming.length, "upcoming date")} (${upcoming.slice(0, 3).map((s) => shortDate(s.start)).join(", ")}${upcoming.length > 3 ? "…" : ""}) · ${plural(seatsLeft(t), "seat")} left`
          : "No upcoming dates"
      )
    );
    li.append(text);
    if (t.builtIn) li.append(el("span", "pill pill--archived", "Built in"));
    else {
      const edit = el("button", "btn-secondary btn-small", "Edit");
      edit.type = "button";
      edit.addEventListener("click", () => openCity(t));
      li.append(edit);
    }
    cityList.append(li);
  }
}

function openCountry(id) {
  current = countries.find((c) => c.id === id) ?? null;
  fillCountry(current);
  renderCountry();
  history.replaceState(null, "", current ? `?country=${encodeURIComponent(current.id)}` : location.pathname);
  heading.focus({ preventScroll: true });
}

newBtn.addEventListener("click", () => {
  if (!confirmDiscard()) return;
  current = null;
  fillCountry(null);
  renderCountry();
  history.replaceState(null, "", location.pathname);
  cf.name.focus();
});

countryForm.addEventListener("input", () => (dirty = true));
window.addEventListener("beforeunload", (e) => {
  if (dirty) e.preventDefault();
});

/** Sends a change; on success reloads the list from the reply. Returns the reply body, or null. */
async function send(path, data, form) {
  if (busy) return null;
  busy = true;
  document.querySelectorAll("#save-country, #delete-country, #save-city, #delete-city").forEach((b) => (b.disabled = true));
  const { res, body } = await api("POST", path, data);
  busy = false;
  document.querySelectorAll("#save-country, #delete-country, #save-city, #delete-city").forEach((b) => (b.disabled = false));
  if (res?.status === 401) return goToLogin(), null;
  if (!res?.ok) {
    showErrors(form, body.errors || {});
    formError(form, body.error || "Something went wrong. Please try again.");
    return null;
  }
  countries = body.countries;
  return body;
}

countryForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  formError(countryForm, "");
  const data = {
    id: current?.id,
    name: cf.name.value,
    region: cf.region.value,
    blurb: cf.blurb.value,
    tag: cf.tag.value,
    visible: cf.visible.checked,
    image: countryPhoto.value(),
  };
  const missing = {};
  if (!data.name) missing.name = "Choose a country.";
  if (!data.region) missing.region = "Choose a region.";
  if (!data.blurb.trim()) missing.blurb = "Enter the card text customers see on Tour Packages.";
  if (!countryPhoto.has()) missing.image = "Add a photo of the country.";
  if (Object.keys(missing).length) {
    formError(countryForm, "Please fill in the highlighted fields.");
    return showErrors(countryForm, missing);
  }
  const body = await send("/api/admin/destinations/country", data, countryForm);
  if (!body) return;
  dirty = false;
  openCountry(body.saved.id);
  say(body.saved.created ? `${body.saved.name} added. Now add its cities.` : "Country saved. The booking site shows the change straight away.");
});

$("delete-country").addEventListener("click", async () => {
  if (!current || !confirm(`Delete ${current.name}? This can't be undone.`)) return;
  const name = current.name;
  const body = await send("/api/admin/destinations/country/delete", { id: current.id }, countryForm);
  if (!body) return;
  dirty = false;
  current = null;
  openCountry(countries[0]?.id);
  say(`${name} deleted.`);
});

/* ---------- city dialog ---------- */
function slotRow(slot = { start: "", seats: 10, booked: 0 }) {
  const tr = el("tr");
  const date = el("input");
  date.type = "date";
  date.value = slot.start;
  date.className = "slot-start";
  date.setAttribute("aria-label", "Departure date");
  const seats = el("input");
  seats.type = "number";
  seats.min = String(slot.booked || 0);
  seats.max = "500";
  seats.step = "1";
  seats.value = String(slot.seats);
  seats.className = "slot-seats";
  seats.setAttribute("aria-label", "Seats offered");
  const ret = el("td", "slot-return");
  const remove = el("button", "slot-remove", "×");
  remove.type = "button";
  remove.setAttribute("aria-label", "Remove this date");
  if (slot.booked) {
    remove.disabled = true;
    remove.title = "Customers have booked this date, so it can't be removed.";
  }
  remove.addEventListener("click", () => {
    tr.remove();
    if (!slotRows.children.length) slotRows.append(slotRow());
  });
  const tdDate = el("td");
  tdDate.append(date);
  const tdSeats = el("td");
  tdSeats.append(seats);
  const tdRemove = el("td");
  tdRemove.append(remove);
  tr.append(tdDate, ret, tdSeats, el("td", null, slot.booked ? `${slot.booked} booked` : "—"), tdRemove);
  return tr;
}

/** Fills in each row's return date and the day hints from the nights field. */
function syncDays() {
  const nights = Number(tf.nights.value);
  const ok = Number.isInteger(nights) && nights > 0;
  $("days-hint").textContent = ok ? `${nights + 1} days / ${plural(nights, "night")}` : "";
  const lines = tf.itinerary.value.split("\n").filter((l) => l.trim()).length;
  $("itinerary-hint").textContent =
    `One line per day.` + (ok ? ` ${plural(lines, "line")} for ${nights + 1} days.` : "");
  for (const tr of slotRows.children) {
    const start = tr.querySelector(".slot-start").value;
    tr.querySelector(".slot-return").textContent = ok && start ? shortDate(addDays(start, nights)) : "—";
  }
}
cityForm.addEventListener("input", syncDays);

function openCity(t) {
  editingTour = t ?? null;
  $("city-kicker").textContent = current.name;
  $("city-heading").textContent = t ? `Edit ${t.city}` : "Add a city";
  tf.city.value = t?.city ?? "";
  tf.price.value = t?.price ?? "";
  tf.nights.value = t?.nights ?? 4;
  tf.blurb.value = t?.blurb ?? "";
  tf.itinerary.value = (t?.itinerary ?? []).join("\n");
  slotRows.replaceChildren(...(t?.slots.length ? t.slots.map(slotRow) : [slotRow()]));
  cityPhoto.set(t?.image ?? null);
  $("delete-city").hidden = !t;
  $("delete-city").disabled = Boolean(t?.bookings);
  $("delete-city").title = t?.bookings ? "Customers have booked this city, so it can't be deleted." : "";
  showErrors(cityForm, {});
  formError(cityForm, "");
  syncDays();
  dlg.showModal();
  tf.city.focus();
}

$("add-city").addEventListener("click", () => openCity(null));
$("add-slot").addEventListener("click", () => {
  const last = [...slotRows.querySelectorAll(".slot-start")].map((i) => i.value).filter(Boolean).sort().pop();
  const row = slotRow({ start: last ? addDays(last, 7) : "", seats: 10, booked: 0 });
  slotRows.append(row);
  syncDays();
  row.querySelector(".slot-start").focus();
});
dlg.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) dlg.close();
});

cityForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  formError(cityForm, "");
  const slots = [...slotRows.children]
    .map((tr) => ({ start: tr.querySelector(".slot-start").value, seats: Number(tr.querySelector(".slot-seats").value) }))
    .filter((s) => s.start); // rows left without a date are ignored
  const data = {
    id: editingTour?.id,
    country: current.id,
    city: tf.city.value,
    price: Number(tf.price.value),
    nights: Number(tf.nights.value),
    blurb: tf.blurb.value,
    itinerary: tf.itinerary.value,
    slots,
    image: cityPhoto.value(),
  };
  const body = await send("/api/admin/destinations/tour", data, cityForm);
  if (!body) return;
  dlg.close();
  current = countries.find((c) => c.id === current.id) ?? null;
  renderCountry();
  say(`${body.saved.city} ${body.saved.created ? "added" : "saved"}. It's on the booking site now${current?.visible ? "" : " (once the country is shown)"}.`);
});

$("delete-city").addEventListener("click", async () => {
  if (!editingTour || !confirm(`Delete ${editingTour.city}? This can't be undone.`)) return;
  const body = await send("/api/admin/destinations/tour/delete", { id: editingTour.id }, cityForm);
  if (!body) return;
  dlg.close();
  current = countries.find((c) => c.id === current.id) ?? null;
  renderCountry();
  say(`${body.saved.city} deleted.`);
});

/* ---------- start ---------- */
async function start() {
  wireFieldErrors(countryForm);
  wireFieldErrors(cityForm);
  const user = await currentUser();
  if (!user) return goToLogin();
  if (!user.isAdmin) return showMessage("Admins only", "Your account doesn't have admin access.");
  showAdminBar(user);

  const { res, body } = await api("GET", "/api/admin/destinations");
  if (!res) return showMessage("Can't reach the server", body.error);
  if (res.status === 401) return goToLogin();
  if (!res.ok) return showMessage("Something went wrong", body.error || "We couldn't load the destinations.");
  countries = body.countries;

  messageBox.hidden = true;
  layout.hidden = false;
  newBtn.hidden = false;
  const wanted = new URLSearchParams(location.search).get("country");
  openCountry(countries.find((c) => c.id === wanted)?.id ?? countries[0]?.id);
}

start();
