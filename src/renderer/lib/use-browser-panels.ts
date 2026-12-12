import { useCallback, useEffect, useRef, useState } from 'react';

const minTree = 180;
const minInspector = 252;
const divider = 6;

/** Remember each requested size separately from the space available in the current window. */
export function useBrowserPanels(root: string, mounted = true, initial?: { folderTreeWidth?: number; inspectorWidth?: number }) {
  const layoutRef = useRef<HTMLDivElement>(null);
  const [layoutWidth, setLayoutWidth] = useState(0);
  const [treeSize, setTreeSize] = useState(initial?.folderTreeWidth);
  const [inspectorSize, setInspectorSize] = useState(initial?.inspectorWidth);
  const [showFolders, setShowFolders] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const previous = useRef({ folders: true, inspector: true });
  const togglePanels = useCallback(() => {
    if (showFolders || showInspector) {
      previous.current = { folders: showFolders, inspector: showInspector };
      setShowFolders(false);
      setShowInspector(false);
    } else {
      setShowFolders(previous.current.folders);
      setShowInspector(previous.current.inspector);
    }
  }, [showFolders, showInspector]);

  useEffect(() => {
    const layout = layoutRef.current;
    if (!mounted || !layout || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? layout.clientWidth;
      if (width > 0) setLayoutWidth(Math.floor(width));
    });
    observer.observe(layout);
    return () => observer.disconnect();
  }, [root, mounted]);

  const width = layoutWidth || window.innerWidth;
  const defaultTree = layoutWidth && width <= 1100 ? 216 : width <= 1320 ? 232 : 252;
  const defaultInspector = width <= 1100 ? 252 : width <= 1320 ? 276 : 296;
  const available = width - 310 - (showFolders ? divider : 0) - (showInspector ? divider : 0);
  const inspectorWidth = Math.max(minInspector, Math.min(
    inspectorSize ?? defaultInspector, available - (showFolders ? minTree : 0),
  ));
  const maxTree = Math.max(minTree, available - (showInspector ? inspectorWidth : 0));
  const treeWidth = Math.min(treeSize ?? defaultTree, maxTree);
  const maxInspector = Math.max(minInspector, Math.min(480, available - (showFolders ? treeWidth : 0)));

  return {
    treeSize, inspectorSize, layoutRef, showFolders, setShowFolders, showInspector, setShowInspector, togglePanels,
    tree: { width: treeWidth, min: minTree, max: maxTree, onResize: setTreeSize },
    inspector: { width: inspectorWidth, min: minInspector, max: maxInspector, onResize: setInspectorSize },
  };
}
