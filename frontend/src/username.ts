/**
 * A username suggestion for an employee: the full name in lower case without spaces (only the characters a
 * username allows), e.g. "Kyaw Min Aung" -> "kyawminaung". When that is taken, a number is added ("kyawminaung2").
 * Falls back to the Employee No. when the name gives fewer than 3 usable characters (e.g. a name in Myanmar script).
 */
export function suggestUsername(fullName: string, employeeNo: string | null, taken: Iterable<string> = []): string {
  const base = fullName.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 95);
  if (base.length < 3) return employeeNo ?? "";
  const used = new Set([...taken].map((u) => u.toLowerCase()));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
}
