/** Pages declared on `item.inside` stay off the sidebar and travel with their parent. */

export function flattenNavItems(items = []) {
  return items.flatMap((item) => [item, ...flattenNavItems(item.inside || [])]);
}

export function pathIsActive(pathname, item, search = '') {
  const [rawPath, rawQuery = ''] = String(item?.path || '').split('?');
  const itemPath = rawPath.split('#')[0];
  const pathActive = item?.exact || itemPath === '/' ? pathname === itemPath : pathname.startsWith(itemPath);
  if (!pathActive) return false;
  if (item.queryExact && !rawQuery && search) return false;
  const queryText = rawQuery.split('#')[0];
  if (!queryText) return true;
  const wanted = new URLSearchParams(queryText);
  const current = new URLSearchParams(search || '');
  for (const [key, value] of wanted.entries()) if (current.get(key) !== value) return false;
  return true;
}

/** The parent plus its related pages, when the current route belongs to that set. */
export function navFamily(nav, pathname, search = '') {
  let best = null;
  const consider = (family) => {
    family.forEach((member) => {
      if (!pathIsActive(pathname, member, search)) return;
      const len = String(member.path || '').split('?')[0].length;
      if (!best || len > best.len) best = { len, family };
    });
  };
  (nav || []).forEach((entry) => {
    const sections = entry.group ? entry.children : [entry];
    sections.forEach((section) => (section.items || []).forEach((item) => {
      consider([item, ...(item.inside || [])]);
    }));
  });
  return best && best.family.length > 1 ? best.family : [];
}
