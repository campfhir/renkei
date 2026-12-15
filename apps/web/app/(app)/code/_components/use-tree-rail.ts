'use client';

/**
 * The file tree's rail beside a pane's editor: shown or hidden, and as
 * wide as the person dragged it (or moved it with the arrow keys),
 * remembered on this browser and giving way when the pane is narrow.
 * The code pane's and a local chat's Files pane's, the same one; where
 * the width lands is pane-layout.model.ts.
 */
import { useEffect, useRef, useState } from 'react';
import {
  TREE_DEFAULT_PX,
  clampTreeWidth,
  readTreeWidth,
  widthFromKey,
  widthFromPointer,
} from './pane-layout.model';

const TREE_KEY = 'code-pane:tree';
const TREE_WIDTH_KEY = 'code-pane:tree-width';

/** `measureKey` changes when the body is drawn anew (the pane's layout), to measure it again. */
export function useTreeRail(measureKey: unknown) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [treeWidth, setTreeWidth] = useState(TREE_DEFAULT_PX);
  // The pane's width as last measured; the tree gives way when it is narrow.
  const [bodyWidth, setBodyWidth] = useState<number | null>(null);
  const shownTreeWidth = clampTreeWidth(treeWidth, bodyWidth);

  useEffect(() => {
    try {
      setTreeOpen(localStorage.getItem(TREE_KEY) !== 'closed');
      setTreeWidth(readTreeWidth(localStorage.getItem(TREE_WIDTH_KEY)));
    } catch {
      // Left open, at its usual width.
    }
  }, []);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => setBodyWidth(body.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [measureKey]);

  const saveTreeWidth = (width: number) => {
    try {
      localStorage.setItem(TREE_WIDTH_KEY, String(width));
    } catch {
      // Not remembered, then.
    }
  };
  const startTreeResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const body = bodyRef.current;
    if (!body) return;
    event.preventDefault();
    const rect = body.getBoundingClientRect();
    let next = shownTreeWidth;
    const move = (moveEvent: PointerEvent) => {
      next = widthFromPointer(moveEvent.clientX, rect.left, rect.width);
      setTreeWidth(next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      saveTreeWidth(next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const resizeTreeByKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (bodyWidth === null) return;
    const next = widthFromKey(event.key, event.shiftKey, shownTreeWidth, bodyWidth);
    if (next === null) return;
    event.preventDefault();
    setTreeWidth(next);
    saveTreeWidth(next);
  };
  const toggleTree = () => {
    setTreeOpen((open) => {
      try {
        localStorage.setItem(TREE_KEY, open ? 'closed' : 'open');
      } catch {
        // Not remembered, then.
      }
      return !open;
    });
  };

  return { bodyRef, treeOpen, toggleTree, shownTreeWidth, startTreeResize, resizeTreeByKey };
}
