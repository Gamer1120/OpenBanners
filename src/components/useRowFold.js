import { useCallback, useLayoutEffect, useState } from "react";

// How many items of a wrapping list fit in its first `rows` rows. It measures
// the real rows (chip widths and the list's width differ), again whenever the
// width changes or the web fonts arrive. The list must give its hidden items
// the `hidden` attribute; while measuring, the class "measuring" shows them.
// Returns the number of items to show, or null when they all fit.
export function countItemsInRows(tops, rows) {
  let rowCount = 0;
  let lastTop = null;

  for (let index = 0; index < tops.length; index += 1) {
    if (lastTop === null || tops[index] > lastTop + 1) {
      rowCount += 1;
      lastTop = tops[index];
    }

    if (rowCount > rows) {
      return index;
    }
  }

  return null;
}

export default function useRowFold(listRef, content, rows, enabled) {
  const [limit, setLimit] = useState(null);

  const measure = useCallback(() => {
    const list = listRef.current;

    if (!list) {
      return;
    }

    list.classList.add("measuring");
    const tops = Array.from(list.children, (item) => item.offsetTop);
    list.classList.remove("measuring");
    const next = countItemsInRows(tops, rows);
    setLimit((current) => (current === next ? current : next));
  }, [listRef, rows]);

  useLayoutEffect(() => {
    const list = listRef.current;

    if (!list || !enabled) {
      return undefined;
    }

    measure();
    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) {
        measure();
      }
    });

    if (typeof ResizeObserver === "undefined") {
      return () => {
        cancelled = true;
      };
    }

    let lastWidth = list.clientWidth;
    const observer = new ResizeObserver(() => {
      if (list.clientWidth !== lastWidth) {
        lastWidth = list.clientWidth;
        measure();
      }
    });
    observer.observe(list);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [listRef, content, enabled, measure]);

  return enabled ? limit : null;
}
