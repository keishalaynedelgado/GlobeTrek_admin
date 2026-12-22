// Date and text formatting for the customer contract page. ISO "YYYY-MM-DD" dates, shown in UTC.
const utc = (iso) => new Date(`${iso}T00:00:00Z`);
const fmt = (iso, opts) => utc(iso).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });

export const shortDate = (iso) => fmt(iso, { month: "short", day: "numeric", year: "numeric" });

/** "Mar 4 – 8, 2027", "Mar 28 – Apr 2, 2027", "Dec 30, 2026 – Jan 3, 2027" */
export function dateRange(a, b) {
  const A = utc(a);
  const B = utc(b);
  const short = { month: "short", day: "numeric" };
  if (A.getUTCFullYear() !== B.getUTCFullYear()) {
    return `${fmt(a, { ...short, year: "numeric" })} – ${fmt(b, { ...short, year: "numeric" })}`;
  }
  const end = A.getUTCMonth() === B.getUTCMonth() ? B.getUTCDate() : fmt(b, short);
  return `${fmt(a, short)} – ${end}, ${B.getUTCFullYear()}`;
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
