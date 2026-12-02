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

  add(fPath, fContent, bin) {
    this.zip.file(fPath, fContent);
    if (!bin && typeof fContent === "string") this.texts.set(fPath, fContent);
  }

  get() {
    return this.zip;
  }

  fileExists(fPath) {
    return this.zip.file(fPath) != null;
  }

  append(fPath, fContent) {
    this.zip.file(fPath, (this.texts.get(fPath) || "") + fContent);
    this.texts.set(fPath, (this.texts.get(fPath) || "") + fContent);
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
