import Delimiter from "./delimiter.js";

/**
 * Code insertion points (CIP): a `*.cipmain.*` text has markers, and the `*.cip.*` fragments give the code of each one
 * between two markers of the same name. Each marker of `main` is replaced by that code, in the order of the fragments;
 * a marker no fragment fills disappears. Texts are normalized (no BOM, LF line ends) as `readFile` does.
 */
export function spliceCip({ main, fragments, start, end }) {
  const { regular, start: from, end: to } = new Delimiter(start, end);
  const source = normalize(main);
  const parts = fragments.map(normalize);
  const nameOf = (marker) =>
    marker
      .substring(marker.indexOf(from) + from.length, marker.indexOf(to))
      .trim();

  let code = "";
  let cursor = 0;
  let match;
  while ((match = regular.exec(source)) !== null) {
    code += source.slice(cursor, match.index) + "\n";
    const insertion = nameOf(match[0]);
    for (const fragment of parts) {
      // its own regular expression: the one of `main` is mid-scan
      const inFragment = new Delimiter(start, end).regular;
      let isFirst = true;
      let open = 0;
      let length = 0;
      let found;
      while ((found = inFragment.exec(fragment)) !== null) {
        if (nameOf(found[0]) === insertion) {
          if (isFirst) {
            isFirst = false;
            open = found.index;
            length = found[0].length;
            continue;
          }
          code += fragment.slice(open + length, found.index) + "\n";
        } else {
          isFirst = true;
        }
      }
    }
    cursor = match.index + match[0].length;
    regular.lastIndex = cursor;
  }
  return code + source.slice(cursor);
}

const normalize = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
