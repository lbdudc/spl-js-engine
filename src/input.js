import { isText } from "istextorbinary";
import { readFile, walkDir, isNode, copyFile } from "./file-utils.js";
import { getExtension } from "./file-utils.js";
import path from "path";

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
    this.codePath = codePath;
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
    const filePaths = Object.keys(this.zip.files)
      .filter((fPath) => fPath.startsWith(this.codePath + "/"))
      .filter((fPath) => !this.zip.files[fPath].dir)
      .filter(
        (fPath) =>
          !fPath.split("/").filter((f) => this.ignore.includes(f)).length
      );
    const promises = [];

    filePaths.forEach((fPath) => {
      const isText = this.fileIsText(fPath);
      promises.push(
        this.zip.files[fPath]
          .async(isText ? "string" : this.zipType)
          .then((fContent) => {
            return cb(fPath.slice(this.codePath.length + 1), fContent, isText);
          })
      );
    });

    return Promise.all(promises);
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
    // a component imported by two others (a diamond) is one component
    if (this.codePath.includes(newCodePath)) return;
    main ? this.codePath.unshift(newCodePath) : this.codePath.push(newCodePath);
  }

  removeCodePath(codePath) {
    if (!codePath) return;
    this.codePath = this.codePath.filter((p) => p !== codePath);
  }

  findFile(nameCip) {
    let self = this;
    let contentCip = [];
    this.codePath.forEach(function (codePath) {
      walkDir(
        codePath,
        (fPath, isFolder) => {
          if (isFolder) return;
          if (fPath.endsWith(nameCip)) {
            const isText = self.fileIsText(fPath);
            contentCip.push(readFile(fPath, !isText));
          }
        },
        self.ignore
      );
    });
    return contentCip;
  }

  copyTemplateCip(tmpCipPath, listCips) {
    let self = this;
    // each code path has its own folder (named after it, so the fragments keep the order of the paths): two components may have
    // a file with the same path, and each one is a fragment
    this.codePath.forEach(function (codePath) {
      if (!codePath) return;
      const key = path
        .resolve(codePath)
        .replace(/^[\\/]+/, "")
        .replace(/:/g, "");
      walkDir(
        codePath,
        (fPath, isFolder) => {
          if (isFolder) return;
          if (listCips.some((cip) => fPath.includes(cip))) {
            copyFile(fPath, path.join(tmpCipPath, key, "__cip__"), codePath);
          }
        },
        self.ignore
      );
    });
  }

  forEachCodeFile(cb) {
    let self = this;
    this.codePath.forEach(function (codePath) {
      walkDir(
        codePath,
        (fPath, isFolder) => {
          if (isFolder) return;
          const isText = self.fileIsText(fPath);
          return cb(
            fPath.replace(codePath + path.sep, ""),
            readFile(fPath, !isText),
            isText
          );
        },
        self.ignore
      );
    });
    return Promise.all([]);
  }
}
