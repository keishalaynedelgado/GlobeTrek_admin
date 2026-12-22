// Field error messages for forms. Each input sits in a .field with a
// <span class="field-error" data-error-for="name"> under it.

export function fieldError(form, name, message) {
  const slot = form.querySelector(`[data-error-for="${name}"]`);
  if (slot) slot.textContent = message || "";
  const input = form.elements[name];
  if (!(input instanceof Element)) return; // missing, or a group of checkboxes / radios
  input.closest(".field")?.classList.toggle("has-error", Boolean(message));
  input.setAttribute("aria-invalid", message ? "true" : "false");
}

/** Shows `errors` ({ field: message }) on the form. Returns true when there are none. */
export function showErrors(form, errors) {
  form.querySelectorAll("[data-error-for]").forEach((el) => fieldError(form, el.dataset.errorFor, ""));
  for (const [name, msg] of Object.entries(errors)) fieldError(form, name, msg);
  const first = form.querySelector("[aria-invalid='true']");
  first?.focus();
  return !first && !Object.keys(errors).length;
}

/** Links each error message to its input for screen readers, and clears it on edit. */
export function wireFieldErrors(form) {
  form.querySelectorAll("[data-error-for]").forEach((el) => {
    const input = form.elements[el.dataset.errorFor];
    if (!(input instanceof Element) || !input.id) return;
    el.id = `${input.id}-error`;
    input.setAttribute("aria-describedby", el.id);
  });
  form.addEventListener("input", (e) => {
    if (e.target.name) fieldError(form, e.target.name, "");
  });
}
