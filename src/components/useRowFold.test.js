import { expect, test } from "vitest";
import { countItemsInRows } from "./useRowFold";

test("counts the items in the first rows from their real tops", () => {
  // Rows of 3, 1 and 2 chips, then a fourth row.
  expect(countItemsInRows([0, 0, 0, 40, 80, 80, 120], 3)).toBe(6);
  expect(countItemsInRows([0, 0, 0, 40, 80, 80, 120], 2)).toBe(4);
  // Everything fits: no fold.
  expect(countItemsInRows([0, 0, 40, 80], 3)).toBeNull();
  expect(countItemsInRows([], 3)).toBeNull();
  // Sub-pixel differences stay one row.
  expect(countItemsInRows([0, 0.5, 40, 40.4, 80, 120], 3)).toBe(5);
});
