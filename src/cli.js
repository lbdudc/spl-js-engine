#!/usr/bin/env node

import meow from "meow";
import fs from "fs";
import path from "path";
import { DerivationEngine, readJsonFromFile, readFile } from "./index.js";
import JSZip from "jszip";
import { pipeline } from "node:stream/promises";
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
  const validation = cli.input.includes("validate");

  // a zip has everything inside; a folder needs a model and code, or a UVL model whose components bring the code
  const isUVL = Boolean(featureModel?.endsWith("uvl"));
  const hasInput = zip || (featureModel && (code || (components && isUVL)));
  if (!hasInput || !["folder", "zip"].includes(outputType)) cli.showHelp();

  const options = {
    code,
    featureModel,
    config,
    extra,
    modelTransformation,
    verbose,
    components,
  };
  const enginePromise = zip
    ? JSZip.loadAsync(fs.readFileSync(zip)).then((zipFile) =>
        cliZip(zipFile, options)
      )
    : cliLocal(options);

  enginePromise
    .then(async (engine) => {
      const productJson = product ? readJsonFromFile(product) : {};

      if (validation) await validate(engine, productJson);

      if (outputType == "folder") {
        await engine.generateProduct(output, productJson);
        finish(output);
      } else {
        await writeZip(engine, productJson, output);
      }
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}

function finish(outputPath) {
  console.log(`Product generated at ${outputPath}`);
  process.exit(0);
}

async function writeZip(engine, productJson, output) {
  const outputZip = output.endsWith(".zip") ? output : output + ".zip";
  fs.mkdirSync(path.dirname(outputZip), { recursive: true });

  const zip = await engine.generateZip(productJson);
  await pipeline(
    zip.generateNodeStream({ type: "nodebuffer", streamFiles: true }),
    fs.createWriteStream(outputZip)
  );
  finish(outputZip);
}

function cliZip(
  zip,
  { code, featureModel, config, extra, modelTransformation, verbose }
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

function cliLocal({
  code,
  featureModel,
  config,
  extra,
  modelTransformation,
  verbose,
  components,
}) {
  // a UVL model is given as a path (it can import components), the other formats as text
  const isUVL = featureModel.endsWith("uvl");
  return new DerivationEngine(
    code,
    isUVL ? featureModel : readFile(featureModel),
    config ? readJsonFromFile(config) : {},
    extra ? readFile(extra) : null,
    modelTransformation ? readFile(modelTransformation) : null,
    verbose,
    isUVL && components ? readJsonFromFile(components) : null
  );
}

function validate(engine, productJson) {
  return engine.analyseAnnotations().then((report) => {
    const featuresConsistency = report.checkAnnotatedFeaturesConsistency();
    const dataConsistency = report.checkAnnotatedDataConsistency(productJson);
    featuresConsistency.errors = featuresConsistency.surplus.count;
    featuresConsistency.warnings = featuresConsistency.missing.count;

    const printConsistency = (title) => {
      console.log(title);
      console.log("============================");
      console.log("Features consistency:");
      console.log(featuresConsistency);
      console.log("============================");
      console.log("Data parameters consistency:");
      console.log(dataConsistency);
      console.log("============================");
    };

    if (featuresConsistency.errors || dataConsistency.errors) {
      printConsistency("Inconsistency errors!");
      throw new Error("The annotations are inconsistent with the model");
    } else if (featuresConsistency.warnings || dataConsistency.warnings) {
      printConsistency("Inconsistency warnings!");
    }
  });
}

cli();
