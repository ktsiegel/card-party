/** Keeps a right-to-left name from reordering the text around it. */
export const isolate = (name: string): string => `\u2068${name}\u2069`;

/** Strings become text, never HTML: some are names that other people typed. */
export function element(tag: string, ...content: (Node | string)[]): HTMLElement {
  const made = document.createElement(tag);
  made.append(...content);
  return made;
}
