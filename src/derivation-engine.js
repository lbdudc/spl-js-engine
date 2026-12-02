import FeatureModel from "./feature-model/feature-model.js";
import TemplateEngine from "./template-engine/template-engine.js";
import AnalysisReport from "./template-engine/analysis-report.js";
import { LocalOutput, ZipOutput } from "./output.js";
import { LocalInput, ZipInput, CIP_DIR } from "./input.js";
import {
  getExtension,
  getFolder,
  getFileName,
  readJsonFromFile,
} from "./file-utils.js";
import _eval from "eval";
import UVLFeatureModel from "./feature-model/feature-model-uvl.js";
import path from "path";
import fs from "fs";
import os from "os";

const CIP_MAIN = ".cipmain";
const CIP = ".cip";
const CIP_DELIMITER = "cip";

const isCipFile = (fPath) => fPath.includes(CIP_MAIN) || fPath.includes(CIP);
const hasContent = (content) =>
  Boolean(content) && (typeof content != "string" || content.trim() !== "");

export default class DerivationEngine {
  constructor(
    codePath,
    featureModel,
    config,
    extraJS,
    modelTransformation,
    verbose,
    components
  ) {
    const promises = [];
    if (typeof codePath === "object" && codePath.zip) {
      // codePath is in fact an object with all the params
      /**
       *
       * @param {zip} zipFile
       * @param {
       *          featureModel: path to feature model within the zip file,
       *          config: path to config within the zip file,
       *          extraJS: path to extra.js within the zip file,
       *          verbose: global verbose flag (boolean)
       *        } opts
       */
      this.input = new ZipInput(codePath.zip, codePath.codePath || "code");
      const names = {
        extraJS: codePath.extraJS || "extra.js",
        featureModel: codePath.featureModel || "model.xml",
        config: codePath.config || "config.json",
        modelTransformation:
          codePath.modelTransformation || "transformation.js",
      };
      const read = (name, assign) =>
        promises.push(this.input.get(name).then(assign));

      if (this.input.exists(names.extraJS)) {
        read(names.extraJS, (content) => (extraJS = content));
      }
      read(names.featureModel, (content) => (featureModel = content));
      read(names.config, (content) => (config = JSON.parse(content)));
      if (this.input.exists(names.modelTransformation)) {
        read(
          names.modelTransformation,
          (content) => (modelTransformation = content)
        );
      }
      verbose = codePath.verbose;
    } else {
      /**
       *
       * @param String codePath - path to the annotated code
       * @param JSON|XML featureModel - feature model in json or xml text
       * @param Object config - json with config options
       * @param JS extraJS - javascript text that work as helper functions during the derivation
       * @param JSFunction modelTransformation - javascript text with a function that transforms the product
       * @param boolean verbose - global verbose flag (boolean)
       */
      if (typeof codePath === "object") {
        ({
          codePath,
          featureModel,
          config,
          extraJS,
          modelTransformation,
          verbose,
          components,
        } = codePath);
      }
      this.input = new LocalInput(codePath);
    }

    return Promise.all(promises)
      .then(() => {
        this.templateEngine = new TemplateEngine({}, extraJS);

        if (config) {
          this.setConfig(config);
        }

        if (featureModel) {
          this.setFeatureModel(featureModel, components);
        }

        if (modelTransformation) {
          this.setModelTransformation(modelTransformation);
        }

        this.verbose = verbose;
      })
      .then(() => {
        return this;
      });
  }

  /** Same arguments as the constructor, as a plain async factory. */
  static create(...args) {
    return new DerivationEngine(...args);
  }

  generateZip(product = {}, opts = {}) {
    return this.generate(product, { type: "zip", verbose: opts.verbose });
  }

  generateProduct(outputPath, product = {}) {
    return this.generate(product, { type: "local", outputPath: outputPath });
  }

  /**
   *
   * @param JSON product - json spec of the product
   * @param {
   *          type = local | zip,
   *          verbose: Boolean - local verbose flag,
   *          outputPath: String
   *        } opts
   *
   */
  generate(product = {}, opts = {}) {
    const verbose = opts.verbose || this.verbose;
    opts.type = opts.type || "zip";

    if (this.modelTransformation) {
      product = this.modelTransformation(product);
    }
    const features = this._prepareFeatures(product.features);

    const data = product.data || {};
    const fileGenerator = this.templateEngine.createFileGenerator(
      features,
      data
    );
    const processor = this.templateEngine.createProcessor(features, data);

    const output =
      opts.type == "zip" ? new ZipOutput() : new LocalOutput(opts.outputPath);
    const tmpRoot = this.components
      ? fs.mkdtempSync(path.join(os.tmpdir(), "spl-cip-"))
      : null;

    const generateFile = (fPath, fContent) => {
      if (verbose) {
        console.log("");
        console.log("Input file.....: " + fPath);
      }

      fileGenerator
        .filesToCreate(
          fContent,
          getExtension(fPath),
          getFileName(fPath),
          "",
          {}
        )
        .forEach((r) => {
          const outputPath = (getFolder(fPath) + "/" + r.fileName).replace(
            "./",
            ""
          );
          if (verbose) {
            console.log("File name..: " + r.fileName);
            console.log("Output file: " + getFolder(fPath) + "/" + r.fileName);
          }
          if (this.components && isCipFile(fPath)) return;

          const generated = processor.process(
            r.fileContent,
            getExtension(fPath),
            r.context
          );
          // with components, a file that another component already wrote gets the new code appended
          const exists = this.components && output.fileExists(fPath);

          if (fContent === "" && !exists) {
            // an empty file of the platform (`__init__.py`, `.gitkeep`) is part of the product
            return output.add(outputPath, "", true);
          }
          if (!hasContent(generated)) return;
          return exists
            ? output.append(outputPath, generated)
            : output.add(outputPath, generated);
        });
    };

    // the executor runs at once, and anything that throws still reaches the cleanup
    return new Promise((resolve) => {
      const input = tmpRoot ? this._spliceCips(tmpRoot, processor) : this.input;
      resolve(
        input.forEachCodeFile((fPath, fContent, isText) =>
          isText
            ? generateFile(fPath, fContent)
            : output.add(fPath, fContent, true)
        )
      );
    })
      .then(() => output.get())
      .finally(() => {
        if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
      });
  }

  /**
   * Code insertion points: splices each `*.cipmain.*` file with its `*.cip.*` fragments in `tmpRoot`.
   * Returns the input of this generation: the code paths plus the spliced folder, which takes the place of the
   * spliced files. It is a copy, so generations that overlap do not see each other's folder.
   */
  _spliceCips(tmpRoot, processor) {
    const tmpPath = tmpRoot + path.sep;
    this.input.copyTemplateCip(tmpPath, [CIP_MAIN, CIP]);
    const inputCip = new LocalInput(tmpPath);
    const outputTmp = new LocalOutput(tmpPath);

    inputCip.forEachCodeFile((fPath, fContent) => {
      if (!getFileName(fPath).includes(CIP_MAIN)) return;

      // `<tmp>/<component>/__cip__/code/<file>` -> `code/<file>`
      const file = fPath.slice(
        fPath.indexOf(CIP_DIR + path.sep) + CIP_DIR.length + 1
      );
      const fragments = inputCip.findFile(file.replace("cipmain", "cip"));
      const spliced = processor.process_cpi(
        fContent,
        CIP_DELIMITER,
        {},
        fragments
      );
      if (hasContent(spliced)) {
        outputTmp.add(file.replace("cipmain.", "").replace("./", ""), spliced);
      }
    });
    return this.input.withCodePath(path.join(tmpRoot, "code"));
  }

  _prepareFeatures(productFeatures) {
    // no feature model (plain copy of the code): nothing to select
    if (!this.featureModel) return {};
    const features = {};
    this.featureModel.completeFeatureSelection(productFeatures).forEach((f) => {
      if (f.includes(".")) {
        const keys = f.split(".");
        let current = features;
        keys.forEach((k, index) => {
          if (index === keys.length - 1) {
            // an object (truthy) already says `X` is selected when `X.Y` is, whatever the order
            if (typeof current[k] !== "object") current[k] = true;
          } else {
            if (typeof current[k] !== "object") {
              current[k] = {};
            }
            current = current[k];
          }
        });
      } else {
        if (typeof features[f] !== "object") features[f] = true;
      }
    });
    return features;
  }

  setModelTransformation(mt) {
    this.modelTransformation = _eval(mt, "transformation.js");
  }

  setFeatureModel(featureModel, components = []) {
    if (!featureModel) throw "feature model must be provided";
    components = components ? components : [];

    if (typeof featureModel == "object") {
      this.featureModel = FeatureModel.fromJson(featureModel);
    } else {
      try {
        this.featureModel = FeatureModel.fromJson(JSON.parse(featureModel));
      } catch (e) {
        if (featureModel.endsWith("uvl")) {
          this.featureModel = FeatureModel.fromUVL(featureModel, components);
          if (Object.keys(components).length > 0) {
            this.components = true;
            this.setComponents(featureModel, components);
          }
        } else {
          this.featureModel = FeatureModel.fromXml(featureModel);
        }
      }
    }

    this.featureModel.validateFeatureModel();
  }

  setConfig(config) {
    if (Array.isArray(config.delimiters)) {
      config.delimiters.forEach((d) => {
        d.extension.forEach((e) => {
          this.input.addHandledExtension(e);
          if (d.delimiter) {
            this.templateEngine.addDelimiters(e, d.delimiter);
          } else {
            this.templateEngine.addDelimiter(e, d.start, d.end);
          }
        });
      });
    }

    if (Array.isArray(config.ignore)) {
      this.input.setIgnorePattern(config.ignore);
    }
  }

  analyseAnnotations() {
    const report = new AnalysisReport(this.featureModel);
    const analyser = this.templateEngine.createAnalyser();

    return this.input
      .forEachCodeFile((fPath, fContent, isText) => {
        if (!isText) return;
        return report.addAnalysis(
          fPath,
          analyser.analyse(fContent, getExtension(fPath))
        );
      })
      .then(() => report);
  }

  setComponents(featureModel, components) {
    const imports = UVLFeatureModel.getUVLImports(featureModel, components);
    imports.forEach(({ name }) => {
      const codePath = components[name];
      const config = readJsonFromFile(path.join(codePath, "config.json"));
      if (Array.isArray(config.delimiters)) {
        config.delimiters.forEach((d) => {
          d.extension.forEach((e) => {
            this.input.addHandledExtension(e);
            this.templateEngine.appendDelimiter(e, d.start, d.end);
          });
        });
      }

      this.input.addCodePath(
        path.join(codePath, "code"),
        name === Object.keys(components)[0]
      );
    });
  }
}
