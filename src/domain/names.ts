// Compare labels as they appear in normal HTML text. Keep the saved names
// and the raw lookup keys used by callers such as the conflict list.
export function visibleText(value = "") {
  return value.replace(/[ \t\n\r\f]+/g, " ").trim();
}

// Only for comparing display labels. Rendering this key would
// change names that rely on joiners, emoji selectors or writing direction.
export function labelKey(value = "") {
  return visibleText(
    value.replace(/\p{Default_Ignorable_Code_Point}/gu, ""),
  ).normalize("NFC");
}

// Search is case-insensitive. Person IDs, roles and skill requirements
// keep their original matching rules outside the search box.
export function labelSearchKey(value: string) {
  return labelKey(value).toLowerCase();
}

export function duplicateNames(people: Iterable<{ name: string }>) {
  const seen = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const { name } of people) {
    const text = labelKey(name);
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
  return !!value?.includes("·") && /·\s*编号\s+[\w-]+$/u.test(labelKey(value));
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
export function labelIndex() {
  const first = new Map<string, string>();
  const repeated = new Set<string>();
  function add(value: string, id: string) {
    const text = labelKey(value);
    const previous = first.get(text);
    if (previous === undefined) first.set(text, id);
    else if (previous !== id) repeated.add(text);
    return text;
  }
  return { add, first, repeated };
}

export function labelLookup() {
  const labels = new Map<string, { text: string; key: string }>();
  const index = labelIndex();
  function add(id: string, value: string) {
    const key = index.add(value, id);
    labels.set(id, { text: visibleText(value), key });
  }
  // A literal "交付（a）" can collide with the label for "交付", and
  // appending its own id may in turn collide with another literal name.
  function needsId(path: string) {
    while (!index.repeated.has(path)) {
      if (!path.endsWith("）")) return false;
      const suffix = /（([\w-]+)）$/u.exec(path);
      if (!suffix) return false;
      const prefix = labels.get(suffix[1])?.key;
      if (prefix === undefined || prefix + suffix[0] !== path) return false;
      path = prefix;
    }
    return true;
  }
  return { add, labels, needsId };
}

export function milestoneCaptions(
  marks: readonly (Named & { date: string })[],
) {
  const dates = labelLookup();
  // Include the date in the key even on compact labels that sit under it.
  for (const m of marks) dates.add(m.id, m.date + " " + visibleText(m.name));
  return new Map(
    marks.map(({ id, name, date }) => {
      const suffix = dates.needsId(dates.labels.get(id)!.key)
        ? "（" + id + "）"
        : "";
      const text = visibleText(name);
      return [
        id,
        { short: text + suffix, full: text + " · " + date + suffix, suffix },
      ];
    }),
  );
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
    const text = labelKey(name);
    const label = displayName(entry, paths.repeated, labelKey(path));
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

// Include empty projects and phases hidden by the active project filter.
export function phaseNames(
  projects: readonly (Named & { phases?: readonly Named[] })[],
) {
  const entries = projects.flatMap((q) =>
    (q.phases ?? []).map(({ id, name }) => ({
      id,
      name,
      path: q.name + " / " + name,
      projectId: q.id,
    })),
  );
  const label = pathLabeler(entries);
  return new Map(
    entries.map((entry) => [
      entry.id,
      { ...label(entry), projectId: entry.projectId },
    ]),
  );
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
    name: visibleText(name ?? id),
    key: add(name ?? id, id),
  }));
  for (const { id, name } of comparedWith) add(name ?? id, id);
  for (const { key } of labels)
    if (key.startsWith("待分配 · ")) repeated.add(key);
  return new Map(
    labels.map((item) => [item.id, displayName(item, repeated, item.key)]),
  );
}
