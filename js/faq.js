// FAQ (faq.html): the questions on the booking site's FAQ page, grouped by topic. Add, edit,
// hide, reorder and delete questions; add, rename, reorder and delete topics.
// Data: GET /api/admin/faq and the POST routes beside it (server/faq.js).
import { api, currentUser, goToLogin, showAdminBar } from "./api.js";
import { showErrors, wireFieldErrors } from "./forms.js";

const BOOKING_SITE = new URL(import.meta.env.VITE_BOOKING_SITE_URL || "http://localhost:5173/");

const $ = (id) => document.getElementById(id);
const messageBox = $("faq-message");
const topicsBox = $("faq-topics");
const actions = $("faq-actions");
const flash = $("flash");

const qDialog = $("question-dialog");
const qForm = $("question-form");
const qf = qForm.elements;
const tDialog = $("topic-dialog");
const tForm = $("topic-form");
const tf = tForm.elements;

let topics = [];
let editingItem = null; // the question in the dialog, or null for a new one
let editingTopic = null; // the topic in the dialog, or null for a new one
let busy = false;

/* ---------- helpers ---------- */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
function button(className, text, onClick, label) {
  const b = el("button", className, text);
  b.type = "button";
  if (label) b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const formError = (form, msg) => (form.querySelector('[data-error="form"]').textContent = msg || "");
const faqUrl = (hash = "") => new URL(`faq.html${hash}`, BOOKING_SITE).href;

function showMessage(title, text) {
  topicsBox.hidden = true;
  actions.hidden = true;
  messageBox.hidden = false;
  messageBox.replaceChildren(el("h2", null, title), el("p", null, text));
}

let flashTimer = 0;
function say(text) {
  flash.textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (flash.textContent = ""), 8000);
}

/** Sends a change; on success keeps the new list from the reply. Returns the reply body, or null. */
async function send(path, data, form) {
  if (busy) return null;
  busy = true;
  document.body.classList.add("is-saving");
  const { res, body } = await api("POST", path, data);
  busy = false;
  document.body.classList.remove("is-saving");
  if (res?.status === 401) return goToLogin(), null;
  if (!res?.ok) {
    if (form) {
      showErrors(form, body.errors || {});
      formError(form, body.error || "Something went wrong. Please try again.");
    } else say(body.error || "Something went wrong. Please try again.");
    return null;
  }
  topics = body.topics;
  render();
  return body;
}

/* ---------- the list ---------- */
function moveButtons(kind, id, index, count) {
  const wrap = el("span", "move-btns");
  const up = button("icon-btn", "↑", () => move(kind, id, "up"), "Move up");
  const down = button("icon-btn", "↓", () => move(kind, id, "down"), "Move down");
  up.dataset.move = `${kind}-${id}-up`;
  down.dataset.move = `${kind}-${id}-down`;
  up.disabled = index === 0;
  down.disabled = index === count - 1;
  wrap.append(up, down);
  return wrap;
}

function questionRow(item, index, count) {
  const li = el("li", `faq-q${item.visible ? "" : " is-hidden"}`);
  const text = el("div", "faq-q-text");
  text.append(el("strong", null, item.question), el("span", null, item.answer.replace(/\s+/g, " ")));
  li.append(text);
  if (!item.visible) li.append(el("span", "pill pill--archived", "Hidden"));
  const tools = el("div", "faq-tools");
  tools.append(moveButtons("item", item.id, index, count), button("btn-secondary btn-small", "Edit", () => openQuestion(item)));
  li.append(tools);
  return li;
}

function topicSection(t, index) {
  const section = el("section", "faq-topic");
  section.setAttribute("aria-labelledby", `topic-${t.id}`);
  const head = el("header", "faq-topic-head");
  const title = el("div");
  const h2 = el("h2", null, t.name);
  h2.id = `topic-${t.id}`;
  const shown = t.items.filter((i) => i.visible).length;
  const hidden = t.items.length - shown;
  const state = el("p", "state");
  if (!t.items.length) state.textContent = "No questions yet · not shown on the FAQ page";
  else {
    state.textContent = `${plural(t.items.length, "question")}${hidden ? ` · ${hidden} hidden` : ""}${shown ? "" : " · not shown on the FAQ page"} · `;
    const link = el("a", null, `faq.html#${t.id}`);
    link.href = faqUrl(`#${t.id}`);
    link.target = "_blank";
    link.rel = "noopener";
    state.append(link);
  }
  title.append(h2, state);
  const tools = el("div", "faq-tools");
  tools.append(
    moveButtons("topic", t.id, index, topics.length),
    button("btn-secondary btn-small", "Rename", () => openTopic(t)),
    button("btn-primary btn-small", "+ Add Question", () => openQuestion(null, t.id))
  );
  head.append(title, tools);
  section.append(head);

  if (!t.items.length) section.append(el("p", "items-empty", "No questions in this topic yet."));
  else {
    const list = el("ol", "faq-questions");
    t.items.forEach((item, i) => list.append(questionRow(item, i, t.items.length)));
    section.append(list);
  }
  return section;
}

function render() {
  if (!topics.length) {
    const empty = el("div", "message");
    empty.append(el("h2", null, "No topics yet"), el("p", null, "Add a topic, such as Booking or Payment, then add questions to it."));
    topicsBox.replaceChildren(empty);
    return;
  }
  topicsBox.replaceChildren(...topics.map(topicSection));
}

async function move(kind, id, direction) {
  const body = await send(`/api/admin/faq/${kind}/move`, { id, direction });
  if (!body) return;
  // Keep the focus on the button that was pressed (or its partner at the end of the list).
  const again = document.querySelector(`[data-move="${kind}-${id}-${direction}"]`);
  const other = document.querySelector(`[data-move="${kind}-${id}-${direction === "up" ? "down" : "up"}"]`);
  (again && !again.disabled ? again : other)?.focus();
}

/* ---------- question dialog ---------- */
function fillTopicOptions(selected) {
  qf.topicId.replaceChildren(new Option("Choose a topic", ""), ...topics.map((t) => new Option(t.name, t.id)));
  qf.topicId.value = selected ?? "";
}

function updateCount() {
  $("answer-count").textContent = qf.answer.value.length.toLocaleString("en-US");
}

function openQuestion(item, topicId) {
  if (!topics.length) return openTopic(null);
  editingItem = item;
  fillTopicOptions(item?.topicId ?? topicId ?? topics[0].id);
  qf.question.value = item?.question ?? "";
  qf.answer.value = item?.answer ?? "";
  qf.visible.checked = item?.visible ?? true;
  updateCount();
  $("question-heading").textContent = item ? "Edit question" : "Add a question";
  $("delete-question").hidden = !item;
  showErrors(qForm, {});
  formError(qForm, "");
  qDialog.showModal();
  qf.question.focus();
}

qf.answer.addEventListener("input", updateCount);

qForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  formError(qForm, "");
  const data = {
    id: editingItem?.id,
    topicId: qf.topicId.value,
    question: qf.question.value,
    answer: qf.answer.value,
    visible: qf.visible.checked,
  };
  const missing = {};
  if (!data.topicId) missing.topicId = "Choose a topic.";
  if (data.question.trim().length < 5) missing.question = "Enter the question.";
  if (data.answer.trim().length < 5) missing.answer = "Enter the answer.";
  if (Object.keys(missing).length) {
    formError(qForm, "Please fill in the highlighted fields.");
    return showErrors(qForm, missing);
  }
  const body = await send("/api/admin/faq/item", data, qForm);
  if (!body) return;
  qDialog.close();
  const { saved } = body;
  say(
    saved.visible
      ? `Question ${saved.created ? "added to" : "saved in"} ${saved.topicName}. It's on the FAQ page now.`
      : `Question ${saved.created ? "added to" : "saved in"} ${saved.topicName}, hidden from the FAQ page.`
  );
});

$("delete-question").addEventListener("click", async () => {
  if (!editingItem || !confirm(`Delete “${editingItem.question}”? This can't be undone. To take it off the FAQ page for now, untick “Show on the FAQ page” instead.`)) return;
  const body = await send("/api/admin/faq/item/delete", { id: editingItem.id }, qForm);
  if (!body) return;
  qDialog.close();
  say("Question deleted.");
});

/* ---------- topic dialog ---------- */
function openTopic(topic) {
  editingTopic = topic;
  tf.name.value = topic?.name ?? "";
  $("topic-heading").textContent = topic ? "Rename topic" : "New topic";
  $("topic-help").textContent = topic
    ? `The heading on the FAQ page. Its link stays faq.html#${topic.id}, so links to it keep working.`
    : "The heading questions are grouped under on the FAQ page. It's added at the end; move it with the arrows.";
  const del = $("delete-topic");
  del.hidden = !topic;
  del.disabled = Boolean(topic?.items.length);
  del.title = topic?.items.length ? "Move or delete its questions first." : "";
  showErrors(tForm, {});
  formError(tForm, "");
  tDialog.showModal();
  tf.name.focus();
}

tForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  formError(tForm, "");
  if (tf.name.value.trim().length < 2) {
    formError(tForm, "Please fill in the highlighted fields.");
    return showErrors(tForm, { name: "Enter the topic's name." });
  }
  const body = await send("/api/admin/faq/topic", { id: editingTopic?.id, name: tf.name.value }, tForm);
  if (!body) return;
  tDialog.close();
  const { saved } = body;
  if (saved.created) {
    say(`${saved.name} added. Add its questions: a topic shows on the FAQ page once it has one.`);
    document.getElementById(`topic-${saved.id}`)?.scrollIntoView({ block: "center" });
  } else say(`Topic saved as ${saved.name}.`);
});

$("delete-topic").addEventListener("click", async () => {
  if (!editingTopic || !confirm(`Delete the topic ${editingTopic.name}?`)) return;
  const body = await send("/api/admin/faq/topic/delete", { id: editingTopic.id }, tForm);
  if (!body) return;
  tDialog.close();
  say(`${body.saved.name} deleted.`);
});

/* ---------- dialogs ---------- */
for (const dialog of [qDialog, tDialog]) {
  dialog.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) dialog.close();
  });
}

$("add-question").addEventListener("click", () => openQuestion(null));
$("add-topic").addEventListener("click", () => openTopic(null));

/* ---------- start ---------- */
async function start() {
  wireFieldErrors(qForm);
  wireFieldErrors(tForm);
  const user = await currentUser();
  if (!user) return goToLogin();
  if (!user.isAdmin) return showMessage("Admins only", "Your account doesn't have admin access.");
  showAdminBar(user);

  const { res, body } = await api("GET", "/api/admin/faq");
  if (!res) return showMessage("Can't reach the server", body.error);
  if (res.status === 401) return goToLogin();
  if (!res.ok) return showMessage("Something went wrong", body.error || "We couldn't load the FAQ.");
  topics = body.topics;

  $("view-faq").href = faqUrl();
  messageBox.hidden = true;
  topicsBox.hidden = false;
  actions.hidden = false;
  render();
}

start();
