import Processor from "./processor.js";
import Delimiter from "./delimiter.js";
import Analyser from "./analyser.js";
import FileGenerator from "./file-generator.js";

export default class TemplateEngine {
  constructor({ startDelimiter, endDelimiter } = {}, extraJS = "") {
    this.delimiters = {};
    if (startDelimiter && endDelimiter) {
      this.addDelimiter("default", startDelimiter, endDelimiter);
    }
    this.extraJS = extraJS;
  }

  createProcessor(features, data) {
    return new Processor(features, data, this.delimiters, this.extraJS);
  }

  createFileGenerator(features, data) {
    return new FileGenerator(features, data, this.delimiters, this.extraJS);
  }

  createAnalyser() {
    return new Analyser(this.delimiters);
  }

  addDelimiter(type, start, end) {
    this.delimiters[type] = new Delimiter(start, end);
  }

  addDelimiters(type, delimiters) {
    this.delimiters[type] = delimiters.map(
      (d) => new Delimiter(d.start, d.end)
    );
  }

  // adds a delimiter to the ones of an extension (one stays a single delimiter, more become a list)
  appendDelimiter(type, start, end) {
    const known = [].concat(this.delimiters[type] ?? []);
    if (known.some((d) => d.start == start && d.end == end)) return;

    const all = [...known, new Delimiter(start, end)];
    this.delimiters[type] = all.length === 1 ? all[0] : all;
  }

  delimiterFor(extension) {
    return this.delimiters[extension];
  }
}
