import Delimiter from "./delimiter.js";

export default class Engine {
  constructor(delimiters = {}, extraJS = "") {
    this.delimiters = delimiters;
    if (!this.delimiters.default) {
      this.delimiters.default = new Delimiter();
    }
    this.extraJS = extraJS || "";
  }

  getDelimiter(extension = "default") {
    if (this.delimiters[extension]) return this.delimiters[extension];
    else return this.delimiters.default;
  }

  // an extension has one delimiter or several (the ones of the components): always as a list
  getDelimiters(extension) {
    return [].concat(this.getDelimiter(extension));
  }

  getTemplateHelperMethods() {
    return `function normalize(str, upper) {
              return str
                .normalize('NFKD')
                .replace(/[\u0300-\u036F]/g, '')
                .replace(/[-_]+/g, ' ')
                .replace(/[^\\w\\s]/gi, '')
                .replace(/\\s(.)/g, function($1) { return $1.toUpperCase(); })
                .replace(/\\s/g, '')
                .replace(/^(.)/, function($1) { return upper ? $1.toUpperCase() : $1.toLowerCase(); });
            }\n
            function log(str) {
              console.log(str);
            }\n
            function comment(str) {
            }\n
            function camelToSnake(string) {
              return string.replace(/[\\w]([A-Z])/g, function(m) {
                return m[0] + "_" + m[1];
              }).toLowerCase();
            }\n
            ${this.extraJS}`;
  }
}
