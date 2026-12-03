import Engine from "./engine.js";
import { spliceCip } from "./cip.js";

export default class Processor extends Engine {
  constructor(features = {}, data = {}, delimiters = {}, extraJS = "") {
    super(delimiters, extraJS);
    this.features = features;
    this.data = data;
  }

  process(str, ext, context) {
    let code = this.getTemplateHelperMethods() + "var lines = [];\n";
    let cursor = 0;

    // an extension has one delimiter or several: every annotation of all of them, in the order of the text
    const matches = this.getDelimiters(ext)
      .flatMap((delimiter) =>
        [...str.matchAll(delimiter.regular)].map((match) => ({
          match,
          // where the annotation itself starts, after the line break or spaces the match can take before it
          token: match.index + match[0].indexOf(delimiter.start),
        }))
      )
      .sort((a, b) => a.match.index - b.match.index);

    for (const { match, token } of matches) {
      // an annotation that two delimiters (or one twice) both found is only one
      if (token < cursor) continue;
      // the line break before the annotation can be the one the previous annotation took
      const shared = match.index < cursor;
      if (!shared) code += _newLine(str.slice(cursor, match.index));
      if (match[1] === "\n" && !shared) {
        // javascriptExpression is 'full-line' and starts at
        // beginning of line, we should add the newline taken by regexp
        code += 'lines.push("\\n");\n';
      }
      code += _newLine(match.slice(1).join(""), true);
      cursor = match.index + match[0].length;
    }
    code += _newLine(str.slice(cursor));

    // eliminating superfluous spaces
    code = (code + 'return lines.join("");').replace(/[\r\t\n]/g, "");

    let template;
    try {
      template = new Function("feature", "data", "context", code);
    } catch (error) {
      if (error instanceof SyntaxError && /\/\/(?!%)/.test(code)) {
        // annotation lines are joined, so a // comment hides the rest
        error.message +=
          " (hint: use /* */ comments inside annotations, a // comment swallows the rest of the template)";
      }
      throw error;
    }
    return template(this.features, this.data, context);
  }

  process_cpi(str, ext, context, contentCipList) {
    // one delimiter or a list of them: each one splices its own markers
    return this.getDelimiters(ext).reduce(
      (main, { start, end }) =>
        spliceCip({ main, fragments: contentCipList, start, end }),
      str
    );
  }
}

// first we escape the \ symbols in the text. Then we focus on special cases
// that need to be escaped.
const _textLine = (line) =>
  'lines.push("'.concat(
    line
      .replace(/\\/g, "\\\\") // \ -> \\
      .replace(/\n/g, "\\n") // line feed \n -> \n
      .replace(/\r/g, "\\r") // carriage return \r -> \r
      .replace(/\t/g, "\\t") // new tab \t -> \t
      .replace(/"/g, '\\"'), // " -> \"
    '");\n'
  );

const _jsLine = (line) =>
  line
    .trim()
    .replace(/\n/g, "")
    .replace(/[ ]{2,}/g, " ")
    .concat("\n");

const _isInterpolatedValue = (line) => line.trim().charAt(0) === "=";

const _interpolatedValue = (line) => `lines.push(${line.trim().substr(1)});\n`;

const _newLine = (line, isJavascript) =>
  isJavascript
    ? _isInterpolatedValue(line)
      ? _interpolatedValue(line)
      : _jsLine(line)
    : _textLine(line);
