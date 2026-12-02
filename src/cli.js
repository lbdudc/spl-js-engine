#!/usr/bin/env node

import meow from "meow";
import fs from "fs";
import path from "path";
import { DerivationEngine, readJsonFromFile, readFile } from "./index.js";
import JSZip from "jszip";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const usage = fs.readFileSync(path.join(__dirname, "../usage.txt"), "utf8");

export function cli() {
  const cli = meow(usage, { importMeta: import.meta });
  const {
    featureModel,
    product,
    config,
    code,
    extra,
    output = "output",
    modelTransformation = null,
    verbose = false,
    zip,
    outputType = "folder",
    components,
  } = cli.flags;
  const validation = cli.input.indexOf("validate") != -1;

  if (!components) {
    if (!(code && featureModel) && !zip) {
      cli.showHelp();
    }
  } else if (!featureModel) {
    cli.showHelp();
  }

  const enginePromise = zip
    ? JSZip.loadAsync(fs.readFileSync(zip)).then((zipFile) =>
        cliZip(
          zipFile,
          code,
          featureModel,
          config,
          extra,
          modelTransformation,
          verbose
        )
      )
    : cliLocal(
        code,
        featureModel,
        config,
        extra,
        modelTransformation,
        verbose,
        components
      );

  enginePromise
    .then((engine) => {
      let productJson = {};
      if (product) {
        productJson = readJsonFromFile(product);
      }

      const validated = validation
        ? validate(engine, productJson)
        : Promise.resolve();

      return validated.then(() => {
        if (outputType == "folder") {
          return engine.generateProduct(output, productJson).then(finish);
        } else if (outputType == "zip") {
          let outputZip = output;
          if (!outputZip.endsWith(".zip")) outputZip += ".zip";

          fs.mkdirSync(path.dirname(outputZip), { recursive: true });
          return engine.generateZip(productJson).then((zip) => {
            zip
              .generateNodeStream({ type: "nodebuffer", streamFiles: true })
              .pipe(fs.createWriteStream(outputZip))
              .on("finish", () => finish(outputZip));
          });
        } else {
          cli.showHelp();
        }
      });
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}

function finish(outputZip) {
  console.log(`Product generated at ${outputZip}`);
  process.exit(0);
}

function cliZip(
  zip,
  code,
  featureModel,
  config,
  extra,
  modelTransformation,
  verbose
) {
  return new DerivationEngine({
    zip,
    codePath: code,
    featureModel,
    config,
    extraJS: extra,
    modelTransformation,
    verbose,
  });
}

function cliLocal(
  code,
  featureModel,
  config,
  extra,
  modelTransformation,
  verbose,
  components
) {
  let configJson = {};
  if (config) {
    configJson = readJsonFromFile(config);
  }

  let mt = null;
  if (modelTransformation) {
    mt = readFile(modelTransformation);
  }

  if (featureModel.endsWith("uvl")) {
    return new DerivationEngine(
      code,
      featureModel,
      configJson,
      extra ? readFile(extra) : null,
      mt,
      verbose,
      components ? readJsonFromFile(components) : null
    );
  } else {
    return new DerivationEngine(
      code,
      readFile(featureModel),
      configJson,
      extra ? readFile(extra) : null,
      mt,
      verbose
    );
  }
}

function validate(engine, productJson) {
  return engine.analyseAnnotations().then((report) => {
    const featuresConsistency = report.checkAnnotatedFeaturesConsistency();
    const dataConsistency = report.checkAnnotatedDataConsistency(productJson);
    featuresConsistency.errors = featuresConsistency.surplus.count;
    featuresConsistency.warnings = featuresConsistency.missing.count;

    if (featuresConsistency.errors || dataConsistency.errors) {
      console.log("Inconsistency errors!");
      console.log("============================");
      console.log("Features consistency:");
      console.log(featuresConsistency);
      console.log("============================");
      console.log("Data parameters consistency:");
      console.log(dataConsistency);
      console.log("============================");
      return;
    } else if (featuresConsistency.warnings || dataConsistency.warnings) {
      console.log("Inconsistency warnings!");
      console.log("============================");
      console.log("Features consistency:");
      console.log(featuresConsistency);
      console.log("============================");
      console.log("Data parameters consistency:");
      console.log(dataConsistency);
      console.log("============================");
    }
  });
}

cli();
