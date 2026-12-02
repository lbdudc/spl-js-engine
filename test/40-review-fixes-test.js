import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import TemplateEngine from "../src/template-engine/template-engine.js";
import AnalysisReport from "../src/template-engine/analysis-report.js";
import FeatureModel from "../src/feature-model/feature-model.js";
import DerivationEngine from "../src/derivation-engine.js";
import { ZipOutput } from "../src/output.js";

suite("#Review fixes");

test("a // comment in an annotation explains why the template fails", () => {
  const p = new TemplateEngine().createProcessor({ A: true }, {});
  assert.throws(
    () =>
      p.process(
        "x\n/*% if (feature.A) { // note %*/\ny\n/*% } %*/\n",
        "js",
        {}
      ),
    /use \/\* \*\/ comments/
  );
});

test("the analyser only reads feature.X / data.x references", () => {
  const a = new TemplateEngine().createAnalyser();
  assert.deepEqual(
    a.analyse(
      "/*% if (myfeature.A && feature.B; && x.data.c) { %*/ /*% } %*/",
      "js"
    ),
    { feature: { B: 1 }, data: {} }
  );
});

test("appendDelimiter does not duplicate a known delimiter", () => {
  const te = new TemplateEngine();
  te.appendDelimiter("js", "/*%", "%*/");
  te.appendDelimiter("js", "//%", "%//");
  te.appendDelimiter("js", "/*%", "%*/");
  te.appendDelimiter("js", "//%", "%//");
  assert.strictEqual(te.delimiters.js.length, 2);
});

test("FeatureIDE xml: string attributes and non-feature children", () => {
  const fm = FeatureModel.fromXml(
    `<featureModel><struct><and abstract="true" name="R">
       <description>text</description>
       <feature abstract="false" mandatory="false" name="A"/>
     </and></struct></featureModel>`
  );
  assert.strictEqual(fm.get("A").abstract, false);
  assert.strictEqual(fm.get("A").mandatory, false);
  assert.deepEqual(fm.completeFeatureSelection([]), ["R"]);
});

test("listFiles reports the real features and featuresByFile tolerates unknown files", () => {
  const report = new AnalysisReport(null);
  report.addAnalysis("a.js", { feature: { X: 2, Y: 1 }, data: {} });
  assert.deepEqual(report.listFiles()[0].features, [
    { feature: "X", count: 2 },
    { feature: "Y", count: 1 },
  ]);
  assert.deepEqual(report.featuresByFile("nope"), []);
});

test("ZipOutput supports append and fileExists", async () => {
  const out = new ZipOutput();
  out.add("a.txt", "one");
  out.append("a.txt", "two");
  assert.ok(out.fileExists("a.txt"));
  assert.ok(!out.fileExists("b.txt"));
  assert.strictEqual(await out.get().file("a.txt").async("string"), "onetwo");
});

test("an empty file of the platform is part of the product", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spl-"));
  fs.mkdirSync(path.join(dir, "code"));
  fs.writeFileSync(path.join(dir, "code", "__init__.py"), "");
  fs.writeFileSync(
    path.join(dir, "code", "a.txt"),
    "/*% if (feature.Nope) { %*/\nx\n/*% } %*/\n"
  );
  const engine = await new DerivationEngine(path.join(dir, "code"));
  await engine.generateProduct(path.join(dir, "out"));
  assert.ok(fs.existsSync(path.join(dir, "out", "__init__.py")));
  assert.ok(!fs.existsSync(path.join(dir, "out", "a.txt")));
  fs.rmSync(dir, { recursive: true });
});

test("UVL names between quotes are the name without the quotes", () => {
  const file = path.join(os.tmpdir(), `quoted-${process.pid}.uvl`);
  fs.writeFileSync(
    file,
    'features\n\t"My-SPL"\n\t\tmandatory\n\t\t\tcore\n\t\toptional\n\t\t\t"my-opt"\nconstraints\n\t"my-opt" => core\n'
  );
  const fm = FeatureModel.fromUVL(file, []);
  fs.rmSync(file);
  assert.deepEqual(fm.featureList, ["my-spl", "core", "my-opt"]);
  assert.deepEqual(fm.completeFeatureSelection(["my-opt"]).sort(), [
    "My-SPL",
    "core",
    "my-opt",
  ]);
});

const fromJson = (struct, constraints = []) =>
  FeatureModel.fromJson({ featureModel: { struct, constraints } });

test("an implication to a conjunction selects all of it", () => {
  const fm = fromJson(
    {
      name: "R",
      type: "and",
      features: [{ name: "A" }, { name: "B" }, { name: "C" }],
    },
    [
      {
        type: "implies",
        first: "A",
        second: { type: "and", first: "B", second: "C" },
      },
    ]
  );
  assert.deepEqual(fm.completeFeatureSelection(["A"]).sort(), [
    "A",
    "B",
    "C",
    "R",
  ]);
});

test("UVL: [1..1] is an alternative, {abstract, hidden} are kept", () => {
  const file = path.join(os.tmpdir(), `card-${process.pid}.uvl`);
  fs.writeFileSync(
    file,
    "features\n\tRoot\n\t\t[1..1]\n\t\t\tX {abstract, hidden}\n\t\t\t\toptional\n\t\t\t\t\tZ\n\t\t\tY\n"
  );
  const fm = FeatureModel.fromUVL(file, []);
  fs.rmSync(file);
  assert.strictEqual(fm.get("Root").type, "ALT");
  assert.ok(fm.get("X").abstract && fm.get("X").hidden);
  assert.ok(fm.toUVL().includes("X {abstract, hidden}"));
  assert.throws(() => fm.completeFeatureSelection(["X", "Y"]));
});

test("toUVL writes an exclusive-or constraint with UVL operators", () => {
  const fm = fromJson(
    {
      name: "R",
      type: "and",
      features: [{ name: "A" }, { name: "B" }, { name: "my-c" }],
    },
    [{ type: "alt", first: "A", second: "my-c" }]
  );
  assert.ok(fm.toUVL().includes('((A | "my-c") & !(A & "my-c"))'), fm.toUVL());
});

test("a feature and its sub-feature both selected do not break the product spec", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spl-"));
  fs.mkdirSync(path.join(dir, "code"));
  fs.writeFileSync(path.join(dir, "code", "a.txt"), "/*%= feature.X.Y %*/\n");
  const model = {
    featureModel: {
      struct: {
        name: "R",
        type: "and",
        features: [{ name: "X" }, { name: "X.Y" }],
      },
    },
  };
  const engine = await new DerivationEngine(path.join(dir, "code"), model, {});
  await engine.generateProduct(path.join(dir, "out"), {
    features: ["X.Y", "X"],
  });
  assert.strictEqual(
    fs.readFileSync(path.join(dir, "out", "a.txt"), "utf8"),
    "true\n"
  );
  fs.rmSync(dir, { recursive: true });
});

test("a component imported twice is one code path", async () => {
  const { LocalInput } = await import("../src/input.js");
  const input = new LocalInput("a");
  input.addCodePath("b");
  input.addCodePath("b");
  assert.deepEqual(input.codePath, ["a", "b"]);
});
