/** Strings become text, never HTML: some are names that other people typed. */
export function element(tag: string, ...content: (Node | string)[]): HTMLElement {
  const made = document.createElement(tag);
  made.append(...content);
  return made;
}
