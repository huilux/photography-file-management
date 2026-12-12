/** Keep nested viewers and their launchers independent, including portals. */
export function isolateDialog(dialog: HTMLElement) {
  const background: Array<{ node: HTMLElement; inert: boolean; hidden: string | null }> = [];
  let branch = dialog;
  while (branch.parentElement) {
    const parent = branch.parentElement;
    for (const node of parent.children) {
      if (node === branch || !(node instanceof HTMLElement)) continue;
      background.push({ node, inert: node.inert === true, hidden: node.getAttribute('aria-hidden') });
      node.inert = true;
      node.setAttribute('aria-hidden', 'true');
    }
    if (parent === document.body) break;
    branch = parent;
  }
  return () => {
    for (const { node, inert, hidden } of background) {
      node.inert = inert;
      if (hidden === null) node.removeAttribute('aria-hidden');
      else node.setAttribute('aria-hidden', hidden);
    }
  };
}

/** A closed disclosure can still have its summary in the native Tab sequence. */
export function canTabTo(node: HTMLElement) {
  if (node.matches(':disabled') || node.tabIndex < 0 || node.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  const closed = node.closest('details:not([open])');
  return !closed || (node.tagName === 'SUMMARY' && node.parentElement === closed);
}
