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
      if (this.input.exists(codePath.extraJS || "extra.js")) {
        promises.push(
          this.input
            .get(codePath.extraJS || "extra.js")
            .then((content) => (extraJS = content))
        );
      }
      promises.push(
        this.input
          .get(codePath.featureModel || "model.xml")
          .then((content) => (featureModel = content))
      );
      promises.push(
        this.input
          .get(codePath.config || "config.json")
          .then((content) => (config = JSON.parse(content)))
      );
      if (
        this.input.exists(codePath.modelTransformation || "transformation.js")
      ) {
        promises.push(
          this.input
            .get(codePath.modelTransformation || "transformation.js")
            .then((content) => (modelTransformation = content))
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

    //Proceso codeInsertionPoint (cip)
    // the code insertion points are spliced in a folder of their own (not the working directory) that is removed at the end
    const tmpRoot = this.components
      ? fs.mkdtempSync(path.join(os.tmpdir(), "spl-cip-"))
      : null;
    const tmpPath = tmpRoot ? tmpRoot + path.sep : "";
    const idCipMain = ".cipmain";
    const idCip = ".cip";
    const delimiterCip = "cip";

    if (this.components) {
      this.input.copyTemplateCip(tmpPath, [idCipMain, idCip]);
      const inputCip = new LocalInput(tmpPath);
      const outputTmp = new LocalOutput(tmpPath);

      inputCip.forEachCodeFile((fPath, fContent) => {
        const fileName = getFileName(fPath);
        if (!fileName.includes(idCipMain)) return;
        // `<code path>/__cip__/code/<file>`: the file as the code folder has it
        let file = fPath.slice(fPath.indexOf("__cip__" + path.sep) + 8);
        let fileCip = file.replace("cipmain", "cip");
        let nameWithoutExt = file.replace("cipmain.", "");
        let contentCip = inputCip.findFile(fileCip);
        const generatedContent = processor.process_cpi(
          fContent,
          delimiterCip,
          {},
          contentCip
        );
        const generatedFilePath = nameWithoutExt.replace("./", "");

        if (
          generatedContent &&
          (typeof generatedContent != "string" || generatedContent.trim())
        ) {
          outputTmp.add(generatedFilePath, generatedContent);
        }
      });
      // the code of a previous generation is not part of this one
      this.input.removeCodePath(this._cipCodePath);
      this._cipCodePath = tmpPath + "code";
      this.input.addCodePath(this._cipCodePath);
    }
    //Fin Proceso codeInsertionPoint (cip)

    return this.input
      .forEachCodeFile((fPath, fContent, isText) => {
        if (!isText) {
          return output.add(fPath, fContent, true);
        }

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
            if (verbose) {
              console.log("File name..: " + r.fileName);
              console.log(
                "Output file: " + getFolder(fPath) + "/" + r.fileName
              );
            }
            if (this.components) {
              if (fPath.includes(idCipMain) || fPath.includes(idCip)) return;
            }
            let valida = this.components ? output.fileExists(fPath) : false;

            const generatedContent = processor.process(
              r.fileContent,
              getExtension(fPath),
              r.context
            );
            const generatedFilePath = (
              getFolder(fPath) +
              "/" +
              r.fileName
            ).replace("./", "");
            if (fContent === "" && !valida) {
              // an empty file of the platform (`__init__.py`, `.gitkeep`) is part of the product
              return output.add(generatedFilePath, "", true);
            }
            if (
              generatedContent &&
              (typeof generatedContent != "string" || generatedContent.trim())
            ) {
              if (valida) {
                return output.append(generatedFilePath, generatedContent);
              } else {
                return output.add(generatedFilePath, generatedContent);
              }
            }
          });
      })
      .then(
        () => {
          if (tmpRoot) this._cleanCip(tmpRoot);
          return output.get();
        },
        (error) => {
          if (tmpRoot) this._cleanCip(tmpRoot);
          throw error;
        }
      );
  }

  _cleanCip(tmpRoot) {
    this.input.removeCodePath(this._cipCodePath);
    this._cipCodePath = null;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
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
            // `X` selected after `X.Y`: the object (truthy) already says so
            if (typeof current[k] !== "object") current[k] = true;
          } else {
            // `X.Y` selected after `X`: X becomes the object that holds Y
            if (typeof current[k] !== "object") {
              current[k] = {};
            }
            current = current[k];
          }
        });
      } else {
        // `X.Y` came first: the object (truthy) already says that X is selected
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
    let names = UVLFeatureModel.getUVLImports(featureModel, components);
    let codePath = "";
    names.forEach((name) => {
      if (typeof name != "string") codePath = components[name.name];
      else codePath = components[name];
      let config = readJsonFromFile(codePath + `${path.sep}config.json`);
      if (Array.isArray(config.delimiters)) {
        config.delimiters.forEach((d) => {
          d.extension.forEach((e) => {
            this.input.addHandledExtension(e);
            this.templateEngine.appendDelimiter(e, d.start, d.end);
          });
        });
      }

      this.input.addCodePath(
        codePath + `${path.sep}code`,
        name === Object.keys(components)[0] ? true : false
      );
    });
  }
}
