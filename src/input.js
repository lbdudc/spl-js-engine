import { isText } from "istextorbinary";
import { readFile, walkDir, isNode, copyFile } from "./file-utils.js";
import { getExtension } from "./file-utils.js";
import path from "path";

// folder of the temporary copy where the code insertion points of a component are spliced
export const CIP_DIR = "__cip__";

class Input {
  constructor() {
    this.handledExtensions = [];
  }

  addHandledExtension(extension) {
    this.handledExtensions.push(extension);
  }

  fileIsText(fPath) {
    return (
      this.handledExtensions.indexOf(getExtension(fPath)) != -1 || isText(fPath)
    );
  }

  // eslint-disable-next-line no-unused-vars
  exists(path) {}
  // eslint-disable-next-line no-unused-vars
  get(path) {}
  // eslint-disable-next-line no-unused-vars
  setIgnorePattern(ignoreArray) {}
  // eslint-disable-next-line no-unused-vars
  forEachCodeFile(cb) {}
}

export class ZipInput extends Input {
  constructor(zipFile, codePath) {
    super();
    this.zip = zipFile;
    // `code/` and `code` are the same folder
    this.codePath = codePath.replace(/[\\/]+$/, "");
    this.ignore = [];
    this.zipType = isNode ? "nodebuffer" : "blob";
  }

  exists(path) {
    return this.zip.files[path] != null;
  }

  get(path) {
    if (!this.exists(path)) {
      return Promise.reject(new Error(`${path} not found in the zip file`));
    }
    return this.zip.files[path].async("string");
  }

  setIgnorePattern(ignoreArray) {
    this.ignore = ignoreArray;
  }

  forEachCodeFile(cb) {
    const isIgnored = (fPath) =>
      fPath.split("/").some((name) => this.ignore.includes(name));
    const filePaths = Object.keys(this.zip.files).filter(
      (fPath) =>
        fPath.startsWith(this.codePath + "/") &&
        !this.zip.files[fPath].dir &&
        !isIgnored(fPath)
    );

    return Promise.all(
      filePaths.map((fPath) => {
        const isText = this.fileIsText(fPath);
        return this.zip.files[fPath]
          .async(isText ? "string" : this.zipType)
          .then((fContent) =>
            cb(fPath.slice(this.codePath.length + 1), fContent, isText)
          );
      })
    );
  }
}

export class LocalInput extends Input {
  constructor(codePath) {
    super();
    this.codePath = [codePath];
    this.ignore = [];
  }

  setIgnorePattern(ignoreArray) {
    this.ignore = ignoreArray;
  }

  addCodePath(newCodePath, main = false) {
    // a component imported twice is added once
    if (this.codePath.includes(newCodePath)) return;
    main ? this.codePath.unshift(newCodePath) : this.codePath.push(newCodePath);
  }

  // a copy of this input that also reads `codePath`; the original is left as it is
  withCodePath(codePath) {
    const copy = Object.create(this);
    copy.codePath = [...this.codePath, codePath];
    copy.handledExtensions = [...this.handledExtensions];
    return copy;
  }

  findFile(nameCip) {
    const contentCip = [];
    this.codePath.forEach((codePath) => {
      walkDir(
        codePath,
        (fPath, isFolder) => {
          if (isFolder) return;
          if (path.relative(codePath, fPath) === nameCip) {
            const isText = this.fileIsText(fPath);
            contentCip.push(readFile(fPath, !isText));
          }
        },
        this.ignore
      );
    });
    return contentCip;
  }

  // copies the files for which `isCipFile(path)` is true, see `copyFile`; returns the folders with copies, in the
  // order of the code paths
  copyTemplateCip(tmpCipPath, isCipFile) {
    // one numbered folder per code path, so same-path files of two components are both kept
    const folders = [];
    this.codePath.forEach((codePath, index) => {
      if (!codePath) return;
      const folder = path.join(tmpCipPath, String(index), CIP_DIR);
      let copied = false;
      walkDir(
        codePath,
        (fPath, isFolder) => {
          if (isFolder) return;
          if (isCipFile(fPath)) {
            copyFile(fPath, folder, codePath);
            copied = true;
          }
        },
        this.ignore
      );
      if (copied) folders.push(folder);
    });
    return folders;
  }

  forEachCodeFile(cb) {
    this.codePath.forEach((codePath) => {
      walkDir(
        codePath,
        (fPath, isFolder) => {
          if (isFolder) return;
          const isText = this.fileIsText(fPath);
          return cb(
            fPath.replace(codePath + path.sep, ""),
            readFile(fPath, !isText),
            isText
          );
        },
        this.ignore
      );
    });
    return Promise.all([]);
  }
}
