import Delimiter from "./delimiter.js";

/**
 * Code insertion points (CIP): a `*.cipmain.*` text has markers, and the `*.cip.*` fragments give the code of each one
 * between two markers of the same name. Each marker of `main` is replaced by that code, in the order of the fragments;
 * a marker no fragment fills disappears. Texts are normalized (no BOM, LF line ends) as `readFile` does.
 */
export function spliceCip({ main, fragments, start, end }) {
  const { regular, start: from, end: to } = new Delimiter(start, end);
  const markers = (text) => [...text.matchAll(regular)];
  const nameOf = (marker) =>
    marker[0]
      .substring(marker[0].indexOf(from) + from.length, marker[0].indexOf(to))
      .trim();

  // the code a fragment gives for a marker: what is between its first mark of that name and each of the next ones
  const codeOf = (fragment, name) => {
    let code = "";
    let first = null;
    for (const mark of markers(fragment)) {
      if (nameOf(mark) !== name) {
        first = null;
      } else if (first === null) {
        first = mark;
      } else {
        code +=
          fragment.slice(first.index + first[0].length, mark.index) + "\n";
        first = null;
      }
    }
    return code;
  };

  const source = normalize(main);
  const parts = fragments.map(normalize);
  let code = "";
  let cursor = 0;
  for (const marker of markers(source)) {
    const before = source.slice(cursor, marker.index);
    // the marker took the line break before it: put it back, unless the marker is the very first line of the text
    const isFirstLine =
      cursor === 0 && before === "" && !marker[0].startsWith("\n");
    code += isFirstLine ? "" : before + "\n";
    code += parts.map((part) => codeOf(part, nameOf(marker))).join("");
    cursor = marker.index + marker[0].length;
  }
  return code + source.slice(cursor);
}

const normalize = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
