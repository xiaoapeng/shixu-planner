export function duplicateNames(people: Iterable<{ name: string }>) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of people) {
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
}

export function displayName(
  person: { name: string; id: string },
  duplicates: ReadonlySet<string>,
) {
  return duplicates.has(person.name)
    ? person.name + " · 编号 " + person.id
    : person.name;
}

// Limits use UTF-16 lengths, as do form maxLength and server validation.
const graphemes =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh", { granularity: "grapheme" })
    : undefined;

export function textPrefix(value: string, limit: number) {
  if (value.length <= limit) return value;
  let end = 0;
  for (const part of graphemes?.segment(value) ?? value) {
    const size = typeof part === "string" ? part.length : part.segment.length;
    if (end + size > limit) break;
    end += size;
  }
  return value.slice(0, end);
}

export function splitTitle(name: string, number: number) {
  return textPrefix(name, 75) + " · " + number;
}

export function memberLabels(people: readonly { name: string; id: string }[]) {
  const repeated = duplicateNames(people);
  return new Map(people.map((p) => [p.id, displayName(p, repeated)]));
}
