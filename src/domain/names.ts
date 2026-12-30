// Compare labels as they appear in normal HTML text. Keep the saved names
// and the raw lookup keys used by callers such as the conflict list.
export function visibleText(value = "") {
  return value.replace(/[ \t\n\r\f]+/g, " ").trim();
}

export function duplicateNames(people: Iterable<{ name: string }>) {
  const seen = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const { name } of people) {
    const text = visibleText(name);
    const first = seen.get(text);
    if (first === undefined) seen.set(text, name);
    else {
      duplicates.add(first);
      duplicates.add(name);
    }
  }
  return duplicates;
}

export function hasIdSuffix(value: string) {
  return /·\s*编号\s+[\w-]+\s*$/u.test(value);
}

export function displayName(
  person: { name: string; id: string },
  duplicates: ReadonlySet<string>,
  key = person.name,
) {
  // A literal name can itself look like a generated label. Delimit the
  // literal part and always end it with this record's own identifier.
  if (hasIdSuffix(person.name))
    return "「" + person.name + "」 · 编号 " + person.id;
  return duplicates.has(key)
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

type Named = { name: string; id: string };

// A name can move to another ID between versions even when it is unique
// within each snapshot. Repeating the same ID does not create a collision.
function labelIndex() {
  const first = new Map<string, string>();
  const repeated = new Set<string>();
  function add(value: string, id: string) {
    const text = visibleText(value);
    const previous = first.get(text);
    if (previous === undefined) first.set(text, id);
    else if (previous !== id) repeated.add(text);
    return text;
  }
  return { add, first, repeated };
}

// A typed name may coincide with another row's expanded path. Resolve
// both forms against the whole tree before filtering rows for display.
type PathEntry = Named & { path: string };
export function pathLabeler(entries: readonly PathEntry[]) {
  const names = labelIndex();
  const paths = labelIndex();
  for (const entry of entries) {
    names.add(entry.name, entry.id);
    paths.add(entry.path, entry.id);
  }
  return (entry: PathEntry) => {
    const { name, path } = entry;
    const text = visibleText(name);
    const label = displayName(entry, paths.repeated, visibleText(path));
    return {
      name: label,
      path:
        label === name
          ? path
          : path.slice(0, path.length - name.length) + label,
      repeated:
        names.repeated.has(text) || (name !== path && paths.first.has(text)),
    };
  };
}

export function distinctLabels(
  items: readonly Named[],
  repeated = duplicateNames(items),
) {
  return new Map(items.map((item) => [item.id, displayName(item, repeated)]));
}

export function memberLabels(
  people: readonly Named[],
  comparedWith: readonly Named[] = [],
) {
  // These fallback labels appear alongside real names in pickers,
  // workload reports, tasks and effort ledgers.
  const { add, repeated } = labelIndex();
  for (const label of [
    "未指派",
    "待分配",
    "未分配",
    "无负责人",
    "原成员",
    "已移除成员",
  ])
    repeated.add(label);
  // Capacity-only inputs can omit display names.
  const labels = people.map(({ id, name }) => ({
    id,
    name: add(name ?? id, id),
  }));
  for (const { id, name } of comparedWith) add(name ?? id, id);
  for (const { name } of labels)
    if (name.startsWith("待分配 · ")) repeated.add(name);
  return distinctLabels(labels, repeated);
}
