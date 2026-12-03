import { writeFile, existsFile, appendFile } from "./file-utils.js";
import JSZip from "jszip";
import path from "path";

class Output {
  constructor() {}

  // eslint-disable-next-line no-unused-vars
  add(fPath, fContent, bin) {}
  get() {}
}

export class ZipOutput extends Output {
  constructor() {
    super();
    this.zip = JSZip();
    this.texts = new Map();
  }

  // the names of a zip use `/`, whatever the system of the paths
  add(fPath, fContent, bin) {
    const name = fPath.replace(/\\/g, "/");
    this.zip.file(name, fContent);
    if (!bin && typeof fContent === "string") this.texts.set(name, fContent);
  }

  get() {
    return this.zip;
  }

  fileExists(fPath) {
    return this.zip.file(fPath.replace(/\\/g, "/")) != null;
  }

  append(fPath, fContent) {
    const name = fPath.replace(/\\/g, "/");
    const text = (this.texts.get(name) || "") + fContent;
    this.zip.file(name, text);
    this.texts.set(name, text);
  }
}

export class LocalOutput extends Output {
  constructor(outputPath) {
    super();
    this.outputPath = outputPath;
  }

  add(fPath, fContent, bin = false) {
    writeFile(this.outputPath + path.sep + fPath, fContent, bin);
  }

  get() {
    return this.outputPath;
  }

  append(fPath, fContent, bin = false) {
    appendFile(this.outputPath + path.sep + fPath, fContent, bin);
  }

  fileExists(fileName) {
    const stats = existsFile(this.outputPath + "/" + fileName);
    try {
      if (stats.isFile()) {
        return true;
      } else {
        return false;
      }
    } catch (e) {
      return false;
    }
  }
}
