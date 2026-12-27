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
