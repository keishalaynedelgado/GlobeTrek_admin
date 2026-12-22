// Turns a contract's plain text into headings, paragraphs and lists. Used by the customer
// contract page and the admin preview, so admins see exactly what customers will see.
//
// Writing format (shown as a hint in the admin editor):
//   # Heading            ## Smaller heading
//   - bullet item        1. numbered item
//   A blank line starts a new paragraph; a single line break stays a line break.
//
// Everything is added with textContent, never innerHTML, so contract text can't inject markup.

export const FORMAT_HINT =
  "Formatting: â€œ# â€ starts a heading, â€œ- â€ a bullet, â€œ1. â€ a numbered item. Leave a blank line between paragraphs.";

/** Renders `text` into `container` (its old content is replaced). */
export function renderContract(container, text) {
  container.replaceChildren();
  let para = null; // paragraph being built
  let list = null; // { el, kind: "ul" | "ol" } being built

  const add = (tag, value) => {
    const el = document.createElement(tag);
    if (value != null) el.textContent = value;
    container.append(el);
    return el;
  };

  for (const raw of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      para = list = null;
      continue;
    }

    const heading = /^(#{1,2})\s+(.*)$/.exec(line);
    const bullet = /^[-*â€¢]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);

    if (heading) {
      para = list = null;
      add(heading[1].length === 1 ? "h3" : "h4", heading[2]);
    } else if (bullet || numbered) {
      para = null;
      const kind = bullet ? "ul" : "ol";
      if (list?.kind !== kind) list = { el: add(kind), kind };
      const li = document.createElement("li");
      li.textContent = (bullet || numbered)[1];
      list.el.append(li);
    } else if (para) {
      para.append(document.createElement("br"), line);
    } else {
      list = null;
      para = add("p", line);
    }
  }

  if (!container.childElementCount) add("p", "This contract has no text yet.").className = "contract-empty";
}
