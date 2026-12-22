// FAQ: the questions on the booking site's FAQ page (Travel_agency_booking/faq.html), grouped
// by topic. Stored in the booking site's database (faq_topics, faq_items); the booking site
// reads them on every visit, so changes show at once. Topic ids are the page anchors
// (faq.html#payment), so renaming a topic keeps its id and its links keep working.
import { db, q } from "./db.js";

export const LIMITS = { topic: 60, question: 200, answer: 3000 };

/** One line, single spaces. */
const line = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** Keeps line breaks (paragraphs), trims each line, at most one blank line in a row. */
const text = (v) =>
  typeof v === "string"
    ? v.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim()
    : "";

const slug = (s) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

function freeId(base) {
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    if (!q.faqTopic.get(id) && !RESERVED.has(id) && !/^q-\d+$/.test(id)) return id;
  }
}
// Ids used by question anchors (faq.html#q-12) and other parts of the page.
const RESERVED = new Set(["faq-list", "q"]);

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

const iso = (sqlite) => (sqlite ? `${sqlite.replace(" ", "T")}Z` : null);

/** Every topic in page order, each with all its questions (shown and hidden). */
export function faqList() {
  const byTopic = new Map();
  for (const i of q.faqItems.all()) {
    if (!byTopic.has(i.topic_id)) byTopic.set(i.topic_id, []);
    byTopic.get(i.topic_id).push({
      id: i.id,
      topicId: i.topic_id,
      question: i.question,
      answer: i.answer,
      visible: Boolean(i.visible),
      updatedAt: iso(i.updated_at),
    });
  }
  return {
    topics: q.faqTopics.all().map((t) => ({ id: t.id, name: t.name, items: byTopic.get(t.id) ?? [] })),
    limits: LIMITS,
  };
}

/* ---------- questions ---------- */
/** { id?, topicId, question, answer, visible } → { id, question, topicName, created } */
export function saveItem(body) {
  const errors = {};
  const question = line(body.question);
  const answer = text(body.answer);
  const topic = q.faqTopic.get(String(body.topicId ?? ""));
  if (!topic) errors.topicId = "Choose a topic.";
  if (question.length < 5) errors.question = "Enter the question.";
  else if (question.length > LIMITS.question) errors.question = `Keep the question under ${LIMITS.question} characters.`;
  if (answer.length < 5) errors.answer = "Enter the answer.";
  else if (answer.length > LIMITS.answer) errors.answer = `Keep the answer under ${LIMITS.answer} characters.`;

  const existing = body.id ? q.faqItem.get(Number(body.id)) : null;
  if (body.id && !existing) return { status: 404, error: "That question no longer exists. Reload the page." };
  if (Object.keys(errors).length) return { status: 422, error: "Please fix the highlighted fields.", errors };

  const row = { topicId: topic.id, question, answer, visible: body.visible === false ? 0 : 1 };
  return transaction(() => {
    let id = existing?.id;
    if (existing) {
      q.updateFaqItem.run({ ...row, id });
      if (existing.topic_id !== topic.id) q.moveFaqItemToEnd.run({ topicId: topic.id, id });
    } else {
      id = Number(q.insertFaqItem.run(row).lastInsertRowid);
    }
    return { id, question, topicName: topic.name, created: !existing, visible: Boolean(row.visible) };
  });
}

export function deleteItem(id) {
  const item = q.faqItem.get(Number(id));
  if (!item) return { status: 404, error: "That question no longer exists. Reload the page." };
  q.deleteFaqItem.run(item.id);
  return { id: item.id, question: item.question };
}

/** Moves a question one place up or down within its topic. */
export function moveItem(id, direction) {
  const item = q.faqItem.get(Number(id));
  if (!item) return { status: 404, error: "That question no longer exists. Reload the page." };
  return transaction(() => {
    const ids = q.faqItemIdsIn.all(item.topic_id).map((r) => r.id);
    if (!reorder(ids, item.id, direction)) return { status: 409, error: "It can't move further that way." };
    ids.forEach((x, i) => q.setFaqItemPosition.run(i, x));
    return { id: item.id, question: item.question };
  });
}

/* ---------- topics ---------- */
/** { id?, name } → { id, name, created } */
export function saveTopic(body) {
  const name = line(body.name);
  if (name.length < 2) return { status: 422, error: "Please fix the highlighted fields.", errors: { name: "Enter the topic's name." } };
  if (name.length > LIMITS.topic) return { status: 422, error: "Please fix the highlighted fields.", errors: { name: `Keep the name under ${LIMITS.topic} characters.` } };
  const existing = body.id ? q.faqTopic.get(String(body.id)) : null;
  if (body.id && !existing) return { status: 404, error: "That topic no longer exists. Reload the page." };
  const same = q.faqTopicByName.get(name);
  if (same && same.id !== existing?.id) return { status: 422, error: "Please fix the highlighted fields.", errors: { name: `There's already a topic called ${same.name}.` } };

  return transaction(() => {
    if (existing) {
      q.renameFaqTopic.run(name, existing.id);
      return { id: existing.id, name, oldName: existing.name, created: false };
    }
    const id = freeId(slug(name) || "topic");
    q.insertFaqTopic.run({ id, name });
    return { id, name, created: true };
  });
}

export function deleteTopic(id) {
  const topic = q.faqTopic.get(String(id ?? ""));
  if (!topic) return { status: 404, error: "That topic no longer exists. Reload the page." };
  const { n } = q.faqItemCountIn.get(topic.id);
  if (n) return { status: 409, error: `${topic.name} still has ${n} question${n === 1 ? "" : "s"}. Move or delete ${n === 1 ? "it" : "them"} first.` };
  q.deleteFaqTopic.run(topic.id);
  return { id: topic.id, name: topic.name };
}

/** Moves a topic one place up or down on the page. */
export function moveTopic(id, direction) {
  const topic = q.faqTopic.get(String(id ?? ""));
  if (!topic) return { status: 404, error: "That topic no longer exists. Reload the page." };
  return transaction(() => {
    const ids = q.faqTopics.all().map((t) => t.id);
    if (!reorder(ids, topic.id, direction)) return { status: 409, error: "It can't move further that way." };
    ids.forEach((x, i) => q.setFaqTopicPosition.run(i, x));
    return { id: topic.id, name: topic.name };
  });
}

/** Swaps id with its neighbour in ids (in place). False if it's already at that end. */
function reorder(ids, id, direction) {
  const i = ids.indexOf(id);
  const j = direction === "up" ? i - 1 : direction === "down" ? i + 1 : -1;
  if (i < 0 || j < 0 || j >= ids.length) return false;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return true;
}
