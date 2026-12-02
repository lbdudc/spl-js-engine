const _DEFAULT_START_DELIMITER = "/*%";
const _DEFAULT_END_DELIMITER = "%*/";
const _jsExpression =
  /(^([ \n\t\r])*(var|if|for|else|switch|case|break|{|}|;))(.*)?/g;
// `feature.X` / `data.x.y`: not preceded by a word char or dot (`myfeature.A`, `a.data.b`), and ended by whitespace,
// an operator or punctuation (`feature.B;` is `B`)
const _reference = (word) =>
  new RegExp("(?<![\\w.$])" + word + "\\.[^\\s|)&;,!=<>}\\][(]+", "g");

export default class Delimiter {
  constructor(
    startDelimiter = _DEFAULT_START_DELIMITER,
    endDelimiter = _DEFAULT_END_DELIMITER
  ) {
    this.start = startDelimiter;
    this.end = endDelimiter;

    this.regular = new RegExp(
      "(([ \\r\\t])+|\\n|^)" +
        _escapeRegExpStr(this.start) +
        "([^=])(([^" +
        _escapeRegExpStr(this.end[0]) +
        "]|\\\\" +
        _escapeRegExpStr(this.end[0]) +
        ")+?)" +
        _escapeRegExpStr(this.end) +
        "\\n|" +
        _escapeRegExpStr(this.start) +
        "(([^" +
        // _escapeRegExpStr(this.end[0]) +
        "]|\\\\" +
        _escapeRegExpStr(this.end[0]) +
        ")+?)" +
        _escapeRegExpStr(this.end),
      "g"
    );

    this.header = new RegExp(
      "^" +
        _escapeRegExpStr(this.start) +
        "@(([^" +
        _escapeRegExpStr(this.end[0]) +
        "]|\\\\" +
        _escapeRegExpStr(this.end[0]) +
        ")+?)" +
        _escapeRegExpStr(this.end),
      "g"
    );

    this.js = _jsExpression;
    this.feature = _reference("feature");
    this.data = _reference("data");
  }

  toString() {
    return `Start: ${this.start}, End: ${this.end}`;
  }
}

const _escapeRegExpStr = (str) =>
  String(str).replace(/[-/|\\{}()[\]^$+*?.]/g, "\\$&");
