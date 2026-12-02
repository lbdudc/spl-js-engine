import FeatureModel from "./feature-model/feature-model.js";
import TemplateEngine from "./template-engine/template-engine.js";
import AnalysisReport from "./template-engine/analysis-report.js";
import { LocalOutput, ZipOutput } from "./output.js";
import { LocalInput, ZipInput } from "./input.js";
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

// a feature model given as an object or as text: json, else xml
const jsonOrXmlModel = (model) => {
  if (typeof model == "object") return FeatureModel.fromJson(model);
  try {
    return FeatureModel.fromJson(JSON.parse(model));
  } catch (e) {
    return FeatureModel.fromXml(model);
  }
};

const CIP_DELIMITER = "cip";

// `x.cipmain.html` has the markers of a code insertion point, `x.cip.html` the code for them
const CIP_MAIN_FILE = /\.cipmain(\.|$)/;
const CIP_FILE = /\.cip(main)?(\.|$)/;
const isCipFile = (fPath) => CIP_FILE.test(getFileName(fPath));
// `dir/x.cipmain.html` -> `dir/x.cip.html` / `dir/x.html`: the marker is the one of the file, not of a folder
const inFileName = (fPath, replacement) =>
  path.join(
    path.dirname(fPath),
    path.basename(fPath).replace(/\.cipmain(\.|$)/, replacement)
  );
const hasContent = (content) =>
  Boolean(content) && (typeof content != "string" || content.trim() !== "");

export default class DerivationEngine {
  /**
   * `await new DerivationEngine(...)` gives the engine: the constructor returns a promise of it. It takes the options
   * of `fromFolder` (or of `fromZip`, when they have a `zip`), or those same options as positional arguments:
   * (codePath, featureModel, config, extraJS, modelTransformation, verbose, components).
   */
  constructor(
    codePath,
    featureModel,
    config,
    extraJS,
    modelTransformation,
    verbose,
    components
  ) {
    const options =
      typeof codePath === "object"
        ? codePath
        : {
            codePath,
            featureModel,
            config,
            extraJS,
            modelTransformation,
            verbose,
            components,
          };
    return options.zip
      ? DerivationEngine.fromZip(options)
      : DerivationEngine.fromFolder(options);
  }

  /** Same arguments as the constructor, as a plain async factory. */
  static create(...args) {
    return new DerivationEngine(...args);
  }

  /**
   * @param {Object} options
   * @param {String} options.codePath - path to the annotated code
   * @param {JSON|XML|String} options.featureModel - feature model as json or xml text, or the path to an uvl file
   * @param {Object} [options.config] - json with config options
   * @param {String} [options.extraJS] - javascript text with helper functions for the derivation
   * @param {String} [options.modelTransformation] - javascript text with a function that transforms the product
   * @param {Boolean} [options.verbose] - global verbose flag
   * @param {Object} [options.components] - folder of each component an uvl model imports
   */
  static async fromFolder({
    codePath,
    featureModel,
    config,
    extraJS,
    modelTransformation,
    verbose,
    components,
  }) {
    const engine = Object.create(DerivationEngine.prototype);
    engine.input = new LocalInput(codePath);
    return engine._setup({
      featureModel,
      config,
      extraJS,
      modelTransformation,
      verbose,
      components,
    });
  }

  /**
   * The paths of the options are within the zip file.
   *
   * @param {Object} options
   * @param {JSZip} options.zip
   * @param {String} [options.codePath="code"]
   * @param {String} [options.featureModel="model.xml"]
   * @param {String} [options.config="config.json"]
   * @param {String} [options.extraJS="extra.js"] - optional
   * @param {String} [options.modelTransformation="transformation.js"] - optional
   * @param {Boolean} [options.verbose]
   */
  static async fromZip(options) {
    const engine = Object.create(DerivationEngine.prototype);
    engine.input = new ZipInput(options.zip, options.codePath || "code");

    const read = (name) => engine.input.get(name);
    const readIfExists = (name) =>
      engine.input.exists(name) ? read(name) : undefined;

    const [featureModel, config, extraJS, modelTransformation] =
      await Promise.all([
        read(options.featureModel || "model.xml"),
        read(options.config || "config.json").then(JSON.parse),
        readIfExists(options.extraJS || "extra.js"),
        readIfExists(options.modelTransformation || "transformation.js"),
      ]);

    return engine._setup({
      featureModel,
      config,
      extraJS,
      modelTransformation,
      verbose: options.verbose,
    });
  }

  _setup({
    featureModel,
    config,
    extraJS,
    modelTransformation,
    verbose,
    components,
  }) {
    this.templateEngine = new TemplateEngine({}, extraJS);

    if (config) this.setConfig(config);
    if (featureModel) this.setFeatureModel(featureModel, components);
    if (modelTransformation) this.setModelTransformation(modelTransformation);
    this.verbose = verbose;
    return this;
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

    // with components, a file that another component already wrote gets the new code appended
    const written = new Set();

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
          const exists = this.components && written.has(outputPath);

          if (fContent === "" && !exists) {
            // an empty file of the platform (`__init__.py`, `.gitkeep`) is part of the product
            written.add(outputPath);
            return output.add(outputPath, "", true);
          }
          if (!hasContent(generated)) return;
          written.add(outputPath);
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
    const folders = this.input.copyTemplateCip(tmpPath, isCipFile);
    if (folders.length === 0) return this.input;

    // the copies of each code path, read in the order of the code paths
    const inputCip = new LocalInput(folders[0]);
    folders.slice(1).forEach((folder) => inputCip.addCodePath(folder));
    inputCip.handledExtensions = [...this.input.handledExtensions];
    const outputTmp = new LocalOutput(tmpPath);

    inputCip.forEachCodeFile((fPath, fContent) => {
      if (!CIP_MAIN_FILE.test(getFileName(fPath))) return;

      // `fPath` is `code/<file>`, relative to the `__cip__` folder of its code path
      const file = fPath;
      const fragments = inputCip.findFile(inFileName(file, ".cip$1"));
      const spliced = processor.process_cpi(
        fContent,
        CIP_DELIMITER,
        {},
        fragments
      );
      if (hasContent(spliced)) {
        outputTmp.add(inFileName(file, "$1"), spliced);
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

  setFeatureModel(featureModel, components) {
    if (!featureModel) throw "feature model must be provided";

    // the components of a previous model are not the ones of this model
    this._clearComponents();

    // a UVL model is a path: it can import components, which need their own folders
    if (typeof featureModel == "string" && featureModel.endsWith("uvl")) {
      components = components || [];
      this.featureModel = FeatureModel.fromUVL(featureModel, components);
      if (Object.keys(components).length > 0) {
        this.components = true;
        this.setComponents(featureModel, components);
      }
    } else {
      this.featureModel = jsonOrXmlModel(featureModel);
    }

    this.featureModel.validateFeatureModel();
  }

  setConfig(config) {
    this._registerDelimiters(config.delimiters, (extension, d) =>
      d.delimiter
        ? this.templateEngine.addDelimiters(extension, d.delimiter)
        : this.templateEngine.addDelimiter(extension, d.start, d.end)
    );

    if (Array.isArray(config.ignore)) {
      this.input.setIgnorePattern(config.ignore);
    }
  }

  // `register(extension, delimiter)` for each extension of the delimiters of a config
  _registerDelimiters(delimiters, register) {
    if (!Array.isArray(delimiters)) return;
    delimiters.forEach((d) =>
      d.extension.forEach((extension) => {
        this.input.addHandledExtension(extension);
        register(extension, d);
      })
    );
  }

  analyseAnnotations() {
    const report = new AnalysisReport(this.featureModel);
    const analyser = this.templateEngine.createAnalyser();

    // with components, the code is what generation reads: the code insertion points spliced, without the fragments
    const tmpRoot = this.components
      ? fs.mkdtempSync(path.join(os.tmpdir(), "spl-cip-"))
      : null;
    return new Promise((resolve) => {
      const input = tmpRoot
        ? this._spliceCips(tmpRoot, this.templateEngine.createProcessor({}, {}))
        : this.input;
      resolve(
        input.forEachCodeFile((fPath, fContent, isText) => {
          if (!isText || (tmpRoot && isCipFile(fPath))) return;
          return report.addAnalysis(
            fPath,
            analyser.analyse(fContent, getExtension(fPath))
          );
        })
      );
    })
      .then(() => report)
      .finally(() => {
        if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
      });
  }

  // what the input and the delimiters were before the components of a model were added to them
  _clearComponents() {
    this.components = false;
    if (!this._base) return;
    this.input.codePath = this._base.codePath;
    this.input.handledExtensions = this._base.handledExtensions;
    this.templateEngine.delimiters = this._base.delimiters;
    this._base = null;
  }

  _saveBase() {
    const delimiters = this.templateEngine.delimiters;
    this._base = {
      codePath: [...this.input.codePath],
      handledExtensions: [...this.input.handledExtensions],
      delimiters: Object.fromEntries(
        Object.entries(delimiters).map(([k, v]) => [
          k,
          Array.isArray(v) ? [...v] : v,
        ])
      ),
    };
  }

  setComponents(featureModel, components) {
    this._saveBase();
    const [mainName] = Object.keys(components);
    UVLFeatureModel.getUVLImports(featureModel, components).forEach(
      ({ name, dir: codePath }) => {
        const config = readJsonFromFile(path.join(codePath, "config.json"));
        // a config has one delimiter (`start`, `end`) or a list of them (`delimiter`) for its extensions
        this._registerDelimiters(config.delimiters, (extension, d) =>
          (d.delimiter ?? [d]).forEach((pair) =>
            this.templateEngine.appendDelimiter(extension, pair.start, pair.end)
          )
        );
        this.input.addCodePath(path.join(codePath, "code"), name === mainName);
      }
    );
  }
}
