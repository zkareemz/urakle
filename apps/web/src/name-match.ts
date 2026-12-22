export function matchByName<Item extends { name: string }>(items: readonly Item[], query: string): Item[] {
  const wanted = query.toLowerCase();
  const starts: Item[] = [];
  const contains: Item[] = [];
  for (const item of items) {
    const name = item.name.toLowerCase();
    if (name.startsWith(wanted)) starts.push(item);
    else if (name.includes(wanted)) contains.push(item);
  }
  return [...starts, ...contains];
}
