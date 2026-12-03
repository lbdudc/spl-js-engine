import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import TemplateEngine from "../src/template-engine/template-engine.js";
import AnalysisReport from "../src/template-engine/analysis-report.js";
import FeatureModel from "../src/feature-model/feature-model.js";
import DerivationEngine from "../src/derivation-engine.js";
import { ZipOutput } from "../src/output.js";
import JSZip from "jszip";
import { removeTmpFolder } from "./test-utils.js";

suite("#Review fixes");

// a private temporary folder, removed after the test whatever its result
const ownDirs = [];
const ownTmpDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spl-"));
  ownDirs.push(dir);
  return dir;
};
afterEach(() => {
  ownDirs
    .splice(0)
    .forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
});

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
  const dir = ownTmpDir();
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
});

test("UVL names between quotes are the name without the quotes", () => {
  const file = path.join(ownTmpDir(), "quoted.uvl");
  fs.writeFileSync(
    file,
    'features\n\t"My-SPL"\n\t\tmandatory\n\t\t\tcore\n\t\toptional\n\t\t\t"my-opt"\nconstraints\n\t"my-opt" => core\n'
  );
  const fm = FeatureModel.fromUVL(file, []);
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
  const file = path.join(ownTmpDir(), "card.uvl");
  fs.writeFileSync(
    file,
    "features\n\tRoot\n\t\t[1..1]\n\t\t\tX {abstract, hidden}\n\t\t\t\toptional\n\t\t\t\t\tZ\n\t\t\tY\n"
  );
  const fm = FeatureModel.fromUVL(file, []);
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
  assert.ok(fm.toUVL().includes('!(A <=> "my-c")'), fm.toUVL());
});

test("a feature and its sub-feature both selected do not break the product spec", async () => {
  const dir = ownTmpDir();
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
});

test("a component imported twice is one code path", async () => {
  const { LocalInput } = await import("../src/input.js");
  const input = new LocalInput("a");
  input.addCodePath("b");
  input.addCodePath("b");
  assert.deepEqual(input.codePath, ["a", "b"]);
});

const tmpDir = (name) => {
  const d = path.join("test/files/tmp", name);
  fs.mkdirSync(path.join(d, "code"), { recursive: true });
  fs.writeFileSync(
    path.join(d, "model.uvl"),
    "features\n\tRoot\n\t\toptional\n\t\t\tA\n"
  );
  return d;
};
const cipDirs = () =>
  fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("spl-cip-"));

suite("#Review fixes: components and zips");
beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

test("a UVL importing a component missing from the components map throws", async () => {
  const d = tmpDir("imp");
  fs.writeFileSync(
    path.join(d, "model.uvl"),
    "imports\n\tghost\nfeatures\n\tRoot\n\t\toptional\n\t\t\tA\n"
  );
  await assert.rejects(
    async () =>
      new DerivationEngine({
        featureModel: path.join(d, "model.uvl"),
        components: { other: d },
      }),
    /"ghost" is imported but is not in the components file/
  );
});

// the temporary folder of the code insertion points is gone, whether the generation worked or not
const cipCleanup = (failed) => async () => {
  const d = tmpDir("cip");
  fs.writeFileSync(path.join(d, "config.json"), "{}");
  fs.writeFileSync(
    path.join(d, "model.uvl"),
    "features\n\tC\n\t\toptional\n\t\t\tA\n"
  );
  fs.writeFileSync(
    path.join(d, "root.uvl"),
    "imports\n\tcomp\nfeatures\n\tRoot\n\t\toptional\n\t\t\tcomp.C\n"
  );
  const gen = async (tpl, out) => {
    fs.writeFileSync(path.join(d, "code", "a.txt"), tpl);
    const engine = await new DerivationEngine({
      featureModel: path.join(d, "root.uvl"),
      components: { comp: d },
    });
    return engine.generateProduct(`test/files/tmp/${out}`, { features: ["A"] });
  };
  const before = cipDirs();
  if (failed) {
    await assert.rejects(
      () => gen("/*% if (feature.A) { // x %*/\n", "bad"),
      /use \/\* \*\/ comments/
    );
  } else {
    await gen("/*% if (feature.A) { %*/\ny\n/*% } %*/\n", "ok");
  }
  assert.deepEqual(cipDirs(), before);
};
test(
  "the temporary cip folder is removed after a generation",
  cipCleanup(false)
);
test(
  "the temporary cip folder is removed after a failed generation",
  cipCleanup(true)
);

test("toUVL quotes names that are not plain identifiers or are reserved", () => {
  const fm = fromJson({
    name: "R",
    type: "and",
    features: [{ name: "plain_1" }, { name: "a b" }, { name: "features" }],
  });
  const uvl = fm.toUVL();
  assert.ok(uvl.includes("plain_1") && !uvl.includes('"plain_1"'), uvl);
  assert.ok(uvl.includes('"a b"'), uvl);
  assert.ok(uvl.includes('"features"'), uvl);
});

test("toUVL rejects a feature with a dot: UVL would read it as an imported component", () => {
  const fm = fromJson({
    name: "R",
    type: "and",
    features: [{ name: "al.CompA" }],
  });
  assert.throws(() => fm.toUVL(), /Cannot write "al.CompA" as UVL/);
});

test("ZipInput.get of a missing path rejects", async () => {
  const { ZipInput } = await import("../src/input.js");
  const zip = await new JSZip()
    .file("a.txt", "x")
    .generateAsync({ type: "nodebuffer" });
  const input = new ZipInput(await JSZip.loadAsync(zip), "code");
  assert.strictEqual(await input.get("a.txt"), "x");
  await assert.rejects(() => input.get("nope.txt"), /not found in the zip/);
});

test("generations that overlap on one engine give the same product", async () => {
  const dir = "test/files/simpleSPLwithComponents";
  const engine = await new DerivationEngine({
    featureModel: `${dir}/model.uvl`,
    components: {
      componentA: `${dir}/componentA`,
      componentB: `${dir}/componentB`,
    },
  });
  const product = { features: ["featureA", "featureC"] };

  const [first, second] = await Promise.all([
    engine.generateZip(product),
    engine.generateZip(product),
  ]);

  const html = (zip) => zip.file("index.html").async("string");
  assert.strictEqual(await html(second), await html(first));
});

test("appendDelimiter keeps one delimiter single and a second one makes a list", () => {
  const engine = new TemplateEngine();
  engine.appendDelimiter("x", "<%", "%>");
  engine.appendDelimiter("x", "<%", "%>");
  assert.strictEqual(engine.delimiterFor("x").start, "<%");

  engine.appendDelimiter("x", "/*%", "*/");
  engine.appendDelimiter("x", "/*%", "*/");
  assert.deepEqual(
    engine.delimiterFor("x").map((d) => d.start),
    ["<%", "/*%"]
  );
});

test("generating twice into the same folder does not append to the first product", async () => {
  const dir = "test/files/simpleSPLwithComponents";
  const engine = await new DerivationEngine({
    featureModel: `${dir}/model.uvl`,
    components: {
      componentA: `${dir}/componentA`,
      componentB: `${dir}/componentB`,
    },
  });
  const product = { features: ["featureA", "featureC"] };
  const out = "test/files/tmp/twice";

  await engine.generateProduct(out, product);
  const first = fs.readFileSync(`${out}/index.html`, "utf8");
  await engine.generateProduct(out, product);

  assert.strictEqual(fs.readFileSync(`${out}/index.html`, "utf8"), first);
});

test("a file with .cip in its name that is not a fragment stays in the product", async () => {
  const d = tmpDir("cipher");
  fs.writeFileSync(path.join(d, "config.json"), "{}");
  fs.writeFileSync(path.join(d, "code", "crypto.cipher.txt"), "secret");
  fs.writeFileSync(
    path.join(d, "root.uvl"),
    "imports\n\tcomp\nfeatures\n\tRoot\n\t\toptional\n\t\t\tcomp.C\n"
  );
  fs.writeFileSync(
    path.join(d, "model.uvl"),
    "features\n\tC\n\t\toptional\n\t\t\tA\n"
  );
  const engine = await new DerivationEngine({
    featureModel: path.join(d, "root.uvl"),
    components: { comp: d },
  });

  const zip = await engine.generateZip({ features: ["A"] });

  assert.strictEqual(
    await zip.file("crypto.cipher.txt").async("string"),
    "secret"
  );
});

suite("#Review fixes: several delimiters for an extension");

const twoDelimiters = () => {
  const engine = new TemplateEngine();
  engine.appendDelimiter("html", "<!--%", "-->");
  engine.appendDelimiter("html", "/*%", "*/");
  return engine;
};

test("the analyser reads the annotations of every delimiter", () => {
  const html =
    "<!--% if (feature.A) { -->\na\n<!--% } -->\n/*% if (data.x) { */\nb\n/*% } */\n";
  const result = twoDelimiters().createAnalyser().analyse(html, "html");
  assert.deepEqual(result, { feature: { A: 1 }, data: { x: 1 } });
});

test("the @ header can use any delimiter of the extension", () => {
  const content =
    "/*%@ return [{ fileName: 'a.html' }, { fileName: 'b.html' }] */\nhi\n";
  const files = twoDelimiters()
    .createFileGenerator({}, {})
    .filesToCreate(content, "html", "x.html", "", {});
  assert.deepEqual(
    files.map((f) => f.fileName),
    ["a.html", "b.html"]
  );
});

test("the same delimiter twice does not run an annotation twice", () => {
  const engine = new TemplateEngine();
  engine.addDelimiters("js", [
    { start: "/*%", end: "*/" },
    { start: "/*%", end: "*/" },
  ]);
  const out = engine
    .createProcessor({ A: true }, {})
    .process("/*% if (feature.A) { */\nyes\n/*% } */\n", "js", {});
  assert.strictEqual(out.match(/yes/g).length, 1);
});

test("code insertion point files without a further extension are recognised", async () => {
  const d = tmpDir("cipbare");
  fs.writeFileSync(
    path.join(d, "config.json"),
    JSON.stringify({
      delimiters: [{ extension: ["cip"], start: "/*→", end: "←*/" }],
    })
  );
  fs.writeFileSync(path.join(d, "code", "layout.cip"), "fragment");
  fs.writeFileSync(
    path.join(d, "root.uvl"),
    "imports\n\tcomp\nfeatures\n\tRoot\n\t\toptional\n\t\t\tcomp.C\n"
  );
  fs.writeFileSync(
    path.join(d, "model.uvl"),
    "features\n\tC\n\t\toptional\n\t\t\tA\n"
  );
  const engine = await new DerivationEngine({
    featureModel: path.join(d, "root.uvl"),
    components: { comp: d },
  });

  const zip = await engine.generateZip({ features: ["A"] });

  assert.strictEqual(zip.file("layout.cip"), null);
});

test("annotations of two delimiters that share a line break are all processed", () => {
  const e = new TemplateEngine();
  e.addDelimiter("html", "/*%", "%*/");
  e.appendDelimiter("html", "<!--%", "%-->");
  const p = e.createProcessor({ A: true }, {});
  assert.strictEqual(
    p.process(
      "a\n/*% if (feature.A) { %*/\n<!--% var x = 1; %-->\nb\n/*% } %*/\nc\n",
      "html",
      {}
    ),
    "a\nb\nc\n"
  );
});

test("the same delimiter twice counts each annotation once", () => {
  const e = new TemplateEngine();
  e.addDelimiters("js", [
    { start: "/*%", end: "%*/" },
    { start: "/*%", end: "%*/" },
  ]);
  const { feature } = e
    .createAnalyser()
    .analyse("/*% if (feature.A) { %*/\n", "js");
  assert.deepStrictEqual(feature, { A: 1 });
});

test("a cip marker after a blank first line keeps the blank line", async () => {
  const { spliceCip } = await import("../src/index.js");
  const out = spliceCip({
    main: "\n/*% m %*/\nrest\n",
    fragments: ["/*% m %*/\nX\n/*% m %*/\n"],
    start: "/*%",
    end: "%*/",
  });
  assert.ok(out.startsWith("\n"), JSON.stringify(out));
});

test("a zip keeps / in the names of the files of a windows path", () => {
  const out = new ZipOutput();
  out.add("a\\b.txt", "one");
  out.append("a\\b.txt", "two");
  assert.deepStrictEqual(Object.keys(out.get().files), ["a/", "a/b.txt"]);
  assert.ok(out.fileExists("a\\b.txt"));
});

test("a zip code path with a trailing slash selects its files", async () => {
  const { ZipInput } = await import("../src/input.js");
  const zip = await JSZip.loadAsync(
    await new JSZip()
      .file("code/a.txt", "x")
      .generateAsync({ type: "nodebuffer" })
  );
  const seen = [];
  await new ZipInput(zip, "code/").forEachCodeFile((f) => seen.push(f));
  assert.deepStrictEqual(seen, ["a.txt"]);
});

suite("#Review fixes: code insertion points and components");
beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

const CIP_CONFIG = JSON.stringify({
  delimiters: [{ extension: ["cip"], start: "/*→", end: "←*/" }],
});

// a component folder with a model, a config and the files of its code folder
const cipComponent = (name, files, config = CIP_CONFIG) => {
  const d = tmpDir(name);
  fs.writeFileSync(path.join(d, "config.json"), config);
  Object.entries(files).forEach(([f, c]) => {
    fs.mkdirSync(path.dirname(path.join(d, "code", f)), { recursive: true });
    fs.writeFileSync(path.join(d, "code", f), c);
  });
  fs.writeFileSync(
    path.join(d, "root.uvl"),
    "imports\n\tcomp\nfeatures\n\tRoot\n\t\toptional\n\t\t\tcomp.C\n"
  );
  fs.writeFileSync(
    path.join(d, "model.uvl"),
    "features\n\tC\n\t\toptional\n\t\t\tA\n"
  );
  return d;
};
const cipEngine = (d) =>
  new DerivationEngine({
    featureModel: path.join(d, "root.uvl"),
    components: { comp: d },
  });
const text = async (zip, f) => zip.file(f).async("string");

test("the marker is replaced in the file name, not in a folder name", async () => {
  const d = cipComponent("cipdir", {
    "cipmain.assets/View.cipmain.html": "a\n/*→ p ←*/\nz\n",
    "cipmain.assets/View.cip.html": "/*→ p ←*/\nmid\n/*→ p ←*/\n",
  });
  const zip = await (await cipEngine(d)).generateZip({ features: ["A"] });
  assert.strictEqual(
    await text(zip, "cipmain.assets/View.html"),
    "a\nmid\nz\n"
  );
});

test("a fragment is only matched by its whole relative path", async () => {
  const d = cipComponent("cipexact", {
    "x.cipmain.js": "a\n/*→ p ←*/\nz\n",
    "sub/code/x.cip.js": "/*→ p ←*/\nnested\n/*→ p ←*/\n",
  });
  const zip = await (await cipEngine(d)).generateZip({ features: ["A"] });
  assert.strictEqual(await text(zip, "x.js"), "a\nz\n");
});

test("two blocks of one marker in a fragment are inserted once each", async () => {
  const { spliceCip } = await import("../src/index.js");
  const out = spliceCip({
    main: "a\n/*→ p ←*/\nz\n",
    fragments: ["/*→ p ←*/\none\n/*→ p ←*/\nmid\n/*→ p ←*/\ntwo\n/*→ p ←*/\n"],
    start: "/*→",
    end: "←*/",
  });
  assert.strictEqual(out, "a\none\ntwo\nz\n");
});

test("a list of delimiters for the cip extension splices too", async () => {
  const d = cipComponent(
    "ciplist",
    {
      "x.cipmain.js": "a\n/*→ p ←*/\nz\n",
      "x.cip.js": "/*→ p ←*/\nhere\n/*→ p ←*/\n",
    },
    JSON.stringify({
      delimiters: [
        { extension: ["cip"], delimiter: [{ start: "/*→", end: "←*/" }] },
      ],
    })
  );
  const zip = await (await cipEngine(d)).generateZip({ features: ["A"] });
  assert.strictEqual(await text(zip, "x.js"), "a\nhere\nz\n");
});

test("a plain model replaces the components of the previous one", async () => {
  const d = cipComponent("cipswap", { "a.txt": "from the component\n" });
  const engine = await cipEngine(d);
  assert.ok(engine.input.codePath.length > 1);

  engine.setFeatureModel({
    featureModel: {
      struct: { name: "Plain", type: "and", features: [{ name: "F" }] },
    },
  });

  assert.strictEqual(engine.components, false);
  assert.strictEqual(engine.input.codePath.length, 1);
  assert.strictEqual(engine.templateEngine.delimiters.cip, undefined);
});

test("validate analyses the spliced code, not the fragments", async () => {
  const d = cipComponent(
    "cipvalidate",
    {
      "x.cipmain.js": "a\n/*→ p ←*/\nz\n",
      "x.cip.js":
        "/*→ p ←*/\nhere\n/*→ p ←*/\n/*→ q ←*/\n/*% data.only.fragment %*/\n/*→ q ←*/\n",
    },
    JSON.stringify({
      delimiters: [
        { extension: ["cip"], start: "/*→", end: "←*/" },
        { extension: ["js"], start: "/*%", end: "%*/" },
      ],
    })
  );
  const report = await (await cipEngine(d)).analyseAnnotations();
  assert.deepStrictEqual(report.checkAnnotatedDataConsistency({}).surplus, []);
});
