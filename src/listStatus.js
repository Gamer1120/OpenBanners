// Bannergress list status (To do / Done / Hidden) shown on banner cards.
const LIST_TYPES = new Set(["todo", "done", "blacklist"]);

export function isListStatus(listType) {
  return LIST_TYPES.has(listType);
}

// " ls-todo" / " ls-done" / " ls-blacklist" for a banner on a Bannergress
// list, "" otherwise: append it to a card's className.
export function listStatusClass(listType) {
  return isListStatus(listType) ? ` ls-${listType}` : "";
}
