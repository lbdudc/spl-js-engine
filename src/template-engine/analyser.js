import Engine from "./engine.js";

export default class Analyser extends Engine {
  constructor(delimiters = {}) {
    super(delimiters);
  }

  analyse(str, ext) {
    const result = { feature: {}, data: {} };

    // the same start/end pair twice (one per component) finds each annotation once
    const pairs = new Map(
      this.getDelimiters(ext).map((d) => [d.start + "\0" + d.end, d])
    );
    for (const delimiter of pairs.values()) {
      for (const match of str.matchAll(delimiter.regular)) {
        const annotation = match.slice(1).join("");
        for (const [ref] of annotation.matchAll(delimiter.feature)) {
          count(result.feature, ref.replace("feature.", ""));
        }
        for (const [ref] of annotation.matchAll(delimiter.data)) {
          count(result.data, ref.replace("data.", ""));
        }
      }
    }

    return result;
  }
}

const count = (counts, name) => {
  counts[name] = (Object.hasOwn(counts, name) ? counts[name] : 0) + 1;
};
