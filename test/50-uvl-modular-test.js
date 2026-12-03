import assert from "assert";
import fs from "fs";
import path from "path";
import { DerivationEngine, FeatureModel, readFile } from "../src/index.js";
import UVLFeatureModel from "../src/feature-model/feature-model-uvl.js";
import { LocalInput } from "../src/input.js";
import { removeTmpFolder } from "./test-utils.js";

suite("#UVL reader/writer and modular engine");

beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

const TMP = "test/files/tmp";

const write = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

// a UVL model from its lines (tabs are added by the caller)
const uvlModel = (lines, name = "m") =>
  write(path.join(TMP, `${name}.uvl`), lines.join("\n") + "\n");

const read = (lines, components = []) =>
  FeatureModel.fromUVL(uvlModel(lines), components);

// a component folder: model, config with html + js delimiters, and its code files
const CONFIG = {
  delimiters: [
    { extension: ["html"], start: "<!--%", end: "-->" },
    { extension: ["js"], start: "/*%", end: "*/" },
    { extension: ["cip"], start: "/*→", end: "←*/" },
  ],
};
const component = (name, modelLines, code = {}, extra = {}) => {
  const dir = path.join(TMP, name);
  write(path.join(dir, "model.uvl"), modelLines.join("\n") + "\n");
  write(path.join(dir, "config.json"), JSON.stringify(CONFIG));
  fs.mkdirSync(path.join(dir, "code"), { recursive: true });
  Object.entries(code).forEach(([f, c]) => write(path.join(dir, "code", f), c));
  Object.entries(extra).forEach(([f, c]) => write(path.join(dir, f), c));
  return dir;
};

const names = (f) => [f.name, ...f.features.flatMap(names)];
const constraints = (fm) => fm.constraintSet.constraints.map(String);
const roundTrip = (fm) =>
  FeatureModel.fromUVL(uvlModel(fm.toUVL().split("\n"), "rt"), []);

suite("#UVL reading: groups");

beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

test("mandatory and optional groups", () => {
  const fm = read([
    "features",
    "\tR",
    "\t\tmandatory",
    "\t\t\tM",
    "\t\toptional",
    "\t\t\tO",
  ]);
  assert.strictEqual(fm.type.toLowerCase(), "and");
  assert.strictEqual(fm.get("M").mandatory, true);
  assert.ok(!fm.get("O").mandatory);
  assert.deepStrictEqual(fm.completeFeatureSelection(["O"]).sort(), [
    "M",
    "O",
    "R",
  ]);
});

test("an or group needs at least one feature, an alternative group exactly one", () => {
  const orFm = read(["features", "\tR", "\t\tor", "\t\t\tA", "\t\t\tB"]);
  assert.strictEqual(orFm.type.toLowerCase(), "or");
  assert.deepStrictEqual(orFm.completeFeatureSelection(["A", "B"]).sort(), [
    "A",
    "B",
    "R",
  ]);

  const altFm = read([
    "features",
    "\tR",
    "\t\talternative",
    "\t\t\tA",
    "\t\t\tB",
  ]);
  assert.strictEqual(altFm.type.toLowerCase(), "alt");
  assert.throws(() => altFm.completeFeatureSelection(["A", "B"]));
});

test("cardinality [1..1] and [1] are alternatives, [1..*] is an or, other bounds are rejected", () => {
  const type = (card) =>
    read([
      "features",
      "\tR",
      `\t\t${card}`,
      "\t\t\tA",
      "\t\t\tB",
      "\t\t\tC",
    ]).type.toLowerCase();
  assert.strictEqual(type("[1..1]"), "alt");
  assert.strictEqual(type("[1]"), "alt");
  assert.strictEqual(type("[1..*]"), "or");
  assert.throws(() => type("[1..3]"), /Unsupported UVL group cardinality/);
  assert.throws(() => type("[2..2]"), /Unsupported UVL group cardinality/);
});

test("nested groups of different kinds", () => {
  const fm = read([
    "features",
    "\tR",
    "\t\tmandatory",
    "\t\t\tM",
    "\t\t\t\talternative",
    "\t\t\t\t\tX",
    "\t\t\t\t\tY",
    "\t\toptional",
    "\t\t\tO",
    "\t\t\t\tor",
    "\t\t\t\t\tP",
    "\t\t\t\t\tQ",
  ]);
  assert.strictEqual(fm.get("M").type.toLowerCase(), "alt");
  assert.strictEqual(fm.get("O").type.toLowerCase(), "or");
  assert.strictEqual(fm.get("X").parent.name, "M");
  assert.deepStrictEqual(names(fm), ["R", "M", "X", "Y", "O", "P", "Q"]);
});

test("abstract and hidden attributes, alone or together", () => {
  const fm = read([
    "features",
    "\tR {abstract}",
    "\t\toptional",
    "\t\t\tA {hidden}",
    "\t\t\tB {abstract, hidden}",
    "\t\t\tC",
  ]);
  assert.ok(fm.abstract && !fm.hidden);
  assert.ok(fm.get("A").hidden && !fm.get("A").abstract);
  assert.ok(fm.get("B").hidden && fm.get("B").abstract);
  assert.ok(!fm.get("C").hidden && !fm.get("C").abstract);
});

test("quoted names lose their quotes, even the root", () => {
  const fm = read([
    "features",
    '\t"my root"',
    "\t\toptional",
    '\t\t\t"a-b"',
    '\t\t\t"c d"',
  ]);
  assert.strictEqual(fm.name, "my root");
  assert.ok(fm.exists("a-b") && fm.exists("c d"));
});

test("a model without constraints has none", () => {
  const fm = read(["features", "\tR", "\t\toptional", "\t\t\tA"]);
  assert.deepStrictEqual(constraints(fm), []);
  assert.ok(!fm.toUVL().includes("constraints"));
});

suite("#UVL reading: constraints");

beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

const withConstraints = (...cs) =>
  read([
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tA",
    "\t\t\tB",
    "\t\t\tC",
    "constraints",
    ...cs.map((c) => `\t${c}`),
  ]);

test("A => B selects B when A is selected", () => {
  const fm = withConstraints("A => B");
  assert.deepStrictEqual(fm.completeFeatureSelection(["A"]).sort(), [
    "A",
    "B",
    "R",
  ]);
  assert.deepStrictEqual(fm.completeFeatureSelection(["C"]).sort(), ["C", "R"]);
});

test("A <=> B selects each one with the other", () => {
  const fm = withConstraints("A <=> B");
  assert.deepStrictEqual(constraints(fm).length, 1);
  assert.ok(fm.completeFeatureSelection(["A"]).includes("B"));
  assert.ok(fm.completeFeatureSelection(["B"]).includes("A"));
});

test("a conjunction as consequence selects both, as premise needs both", () => {
  const fm = withConstraints("A => (B & C)", "(B & C) => A");
  assert.ok(
    ["B", "C"].every((f) => fm.completeFeatureSelection(["A"]).includes(f))
  );
  assert.ok(!fm.completeFeatureSelection(["B"]).includes("A"));
  assert.ok(fm.completeFeatureSelection(["B", "C"]).includes("A"));
});

test("a disjunction and a negation are read with their operands in order", () => {
  const fm = withConstraints("A => (B | C)", "!(B & C)", "A => !C");
  assert.deepStrictEqual(constraints(fm), [
    "(A => (B OR C))",
    "!(B AND C)",
    "(A => !C)",
  ]);
  const selection = fm.completeFeatureSelection(["A", "B"]);
  assert.ok(selection.includes("B") && !selection.includes("C"));
  assert.throws(() => fm.completeFeatureSelection(["A", "B", "C"]));
});

test("parentheses group nested operators", () => {
  const fm = withConstraints("(A & (B | C)) => R", "((A))");
  assert.strictEqual(constraints(fm)[0], "((A AND (B OR C)) => R)");
  assert.strictEqual(constraints(fm)[1], "A");
});

test("an unknown feature in a constraint fails when the selection is completed", () => {
  assert.throws(
    () => withConstraints("A => Zzz").completeFeatureSelection(["A"]),
    /Zzz not found/
  );
});

test("an unsupported constraint throws a readable error", () => {
  assert.throws(
    () => withConstraints("A + B > 3"),
    (e) => e instanceof Error
  );
});

suite("#UVL writing");

beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

test("round trip keeps every group kind, attributes and mandatory", () => {
  const fm = read([
    "features",
    "\tR {abstract}",
    "\t\tmandatory",
    "\t\t\tM {hidden}",
    "\t\t\t\talternative",
    "\t\t\t\t\tX",
    "\t\t\t\t\tY",
    "\t\toptional",
    "\t\t\tO",
    "\t\t\tP",
    "\t\t\t\tor",
    "\t\t\t\t\tQ",
    "\t\t\t\t\tS",
  ]);
  const again = roundTrip(fm);
  assert.deepStrictEqual(names(again), names(fm));
  assert.strictEqual(again.toUVL(), fm.toUVL());
  assert.ok(again.get("M").mandatory && !again.get("O").mandatory);
  assert.strictEqual(again.get("M").type.toLowerCase(), "alt");
  assert.strictEqual(again.get("P").type.toLowerCase(), "or");
  assert.ok(again.abstract && again.get("M").hidden);
});

test("round trip keeps the constraints", () => {
  const fm = withConstraints("A => B", "!(B & C)", "(A | B) <=> C", "A => !B");
  const again = roundTrip(fm);
  assert.deepStrictEqual(constraints(again), constraints(fm));
  assert.ok(fm.toUVL().split("\n").includes("constraints"));
});

test("round trip of names that need quotes", () => {
  const fm = read([
    "features",
    '\t"my root"',
    "\t\toptional",
    '\t\t\t"a-b"',
    "\t\t\tc",
    "constraints",
    '\t"a-b" => c',
  ]);
  const uvl = fm.toUVL();
  assert.ok(uvl.includes('\t"my root"') && uvl.includes('"a-b"'));
  assert.ok(uvl.includes("c") && !uvl.includes('"c"'));
  const again = roundTrip(fm);
  assert.deepStrictEqual(names(again), ["my root", "a-b", "c"]);
  assert.deepStrictEqual(constraints(again), constraints(fm));
});

test("a root with only a mandatory child writes just that group", () => {
  const uvl = read(["features", "\tR", "\t\tmandatory", "\t\t\tA"]).toUVL();
  assert.strictEqual(uvl, "features\n\tR {abstract}\n\t\tmandatory\n\t\t\tA"); // the root of a feature model is always abstract
});

suite("#UVL imports (getUVLImports)");

beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

test("a plain model has no imports", () => {
  const file = uvlModel(["features", "\tR"]);
  assert.deepStrictEqual(UVLFeatureModel.getUVLImports(file), []);
  assert.deepStrictEqual(UVLFeatureModel.getUVLImports(file, {}), []);
});

test("imports with and without alias, no components map", () => {
  const file = uvlModel(["imports", "\ta", "\tb as bee", "features", "\tR"]);
  const imports = UVLFeatureModel.getUVLImports(file);
  assert.deepStrictEqual(
    imports.map(({ name, alias }) => [name, alias]),
    [
      ["a", null],
      ["b", "bee"],
    ]
  );
});

test("with the components map the imports of components come after theirs, depth first", () => {
  const c = component("c", ["features", "\tC"]);
  const b = component("b", [
    "imports",
    "\tc",
    "features",
    "\tB",
    "\t\toptional",
    "\t\t\tc.C",
  ]);
  const d = component("d", ["features", "\tD"]);
  const a = component("a", ["imports", "\tb", "\td", "features", "\tA"]);
  const file = uvlModel(["imports", "\ta", "features", "\tR"]);
  void a;
  const imports = UVLFeatureModel.getUVLImports(file, { a, b, c, d });
  assert.deepStrictEqual(
    imports.map((i) => i.name),
    ["a", "b", "c", "d"]
  );
});

test("a component missing from the map names it in the error", () => {
  const file = uvlModel(["imports", "\tghost", "features", "\tR"]);
  assert.throws(
    () => UVLFeatureModel.getUVLImports(file, { other: "x" }),
    /The component "ghost" is imported but is not in the components file/
  );
});

test("a nested component missing from the map also throws", () => {
  const a = component("a", ["imports", "\tdeep", "features", "\tA"]);
  const file = uvlModel(["imports", "\ta", "features", "\tR"]);
  assert.throws(
    () => UVLFeatureModel.getUVLImports(file, { a }),
    /"deep" is imported/
  );
});

suite("#Modular UVL");

beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

test("a component feature is named alias.Feature with the alias of the import", () => {
  const a = component("a", [
    "features",
    "\tCompA",
    "\t\toptional",
    "\t\t\tX",
    "\t\t\tY",
  ]);
  const fm = read(
    [
      "imports",
      "\ta as al",
      "features",
      "\tR",
      "\t\toptional",
      "\t\t\ta.CompA",
    ],
    { a }
  );
  assert.deepStrictEqual(names(fm), ["R", "al.CompA", "al.X", "al.Y"]);
});

test("without `as` the alias is the namespace of the component", () => {
  const a = component("a", [
    "namespace ns",
    "features",
    "\tCompA",
    "\t\toptional",
    "\t\t\tX",
  ]);
  const fm = read(
    ["imports", "\ta", "features", "\tR", "\t\toptional", "\t\t\ta.CompA"],
    { a }
  );
  assert.deepStrictEqual(names(fm), ["R", "ns.CompA", "ns.X"]);
});

test("the root of the component can be referenced by its alias", () => {
  const a = component("a", ["features", "\tCompA", "\t\toptional", "\t\t\tX"]);
  const fm = read(
    [
      "imports",
      "\ta as al",
      "features",
      "\tR",
      "\t\toptional",
      "\t\t\tal.CompA",
    ],
    { a }
  );
  assert.deepStrictEqual(names(fm), ["R", "al.CompA", "al.X"]);
});

test("constraints reference component features by alias or by component name", () => {
  const a = component("a", ["features", "\tCompA", "\t\toptional", "\t\t\tX"]);
  const fm = read(
    [
      "imports",
      "\ta as al",
      "features",
      "\tR",
      "\t\toptional",
      "\t\t\tO",
      "\t\t\ta.CompA",
      "constraints",
      "\tO => al.X",
      "\ta.X => O",
    ],
    { a }
  );
  assert.deepStrictEqual(constraints(fm), ["(O => al.X)", "(al.X => O)"]);
  assert.ok(fm.completeFeatureSelection(["O"]).includes("al.X"));
});

test("constraints of the component model are read too", () => {
  const a = component("a", [
    "features",
    "\tCompA",
    "\t\toptional",
    "\t\t\tX",
    "\t\t\tY",
    "constraints",
    "\tX => Y",
  ]);
  const fm = read(
    [
      "imports",
      "\ta as al",
      "features",
      "\tR",
      "\t\toptional",
      "\t\t\ta.CompA",
    ],
    { a }
  );
  assert.deepStrictEqual(constraints(fm), ["(al.X => al.Y)"]);
});

test("a component that imports another brings its folder through components.json", () => {
  const c = component("c", [
    "namespace nc",
    "features",
    "\tCompC",
    "\t\toptional",
    "\t\t\tZ",
  ]);
  const b = component(
    "b",
    [
      "namespace nb",
      "imports",
      "\tc",
      "features",
      "\tCompB",
      "\t\toptional",
      "\t\t\tc.CompC",
    ],
    {},
    { "components.json": JSON.stringify({ c }) }
  );
  const fm = read(
    ["imports", "\tb", "features", "\tR", "\t\toptional", "\t\t\tb.CompB"],
    { b }
  );
  assert.deepStrictEqual(names(fm), ["R", "nb.CompB", "nc.CompC", "nc.Z"]);
});

test("a component that imports another without components.json throws", () => {
  const c = component("c", ["features", "\tCompC"]);
  const b = component("b", [
    "imports",
    "\tc",
    "features",
    "\tCompB",
    "\t\toptional",
    "\t\t\tc.CompC",
  ]);
  assert.throws(
    () =>
      read(
        ["imports", "\tb", "features", "\tR", "\t\toptional", "\t\t\tb.CompB"],
        { b }
      ),
    /Error reading the JSON file/
  );
  void c;
});

test("a component used in the model but not in the components map is not read", () => {
  const fm = read(
    ["imports", "\tghost", "features", "\tR", "\t\toptional", "\t\t\tghost.G"],
    {}
  );
  assert.deepStrictEqual(names(fm), ["R"]);
});

test("the engine throws when an imported component is not in the components map", async () => {
  const a = component("a", ["features", "\tCompA"]);
  const file = uvlModel([
    "imports",
    "\ta",
    "\tb",
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\ta.CompA",
  ]);
  await assert.rejects(
    async () => new DerivationEngine({ featureModel: file, components: { a } }),
    /"b" is imported but is not in the components file/
  );
});

suite("#Modular engine: code paths and generation");

beforeEach(removeTmpFolder);
afterEach(removeTmpFolder);

test("the first component is the main code path, the others follow in import order", async () => {
  const a = component("a", ["features", "\tCompA"]);
  const b = component("b", ["features", "\tCompB"]);
  const c = component("c", ["features", "\tCompC"]);
  const file = uvlModel([
    "imports",
    "\ta",
    "\tb",
    "\tc",
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\ta.CompA",
    "\t\t\tb.CompB",
    "\t\t\tc.CompC",
  ]);
  const engine = await new DerivationEngine({
    featureModel: file,
    components: { c, b, a },
  });
  assert.deepStrictEqual(
    engine.input.codePath.filter(Boolean),
    [c, a, b].map((d) => path.join(d, "code"))
  );
});

test("a component imported twice (diamond) gives one code path", async () => {
  const d = component("d", ["features", "\tCompD", "\t\toptional", "\t\t\tDF"]);
  const b = component(
    "b",
    ["imports", "\td", "features", "\tCompB", "\t\toptional", "\t\t\td.CompD"],
    {},
    { "components.json": JSON.stringify({ d }) }
  );
  const c = component(
    "c",
    ["imports", "\td", "features", "\tCompC", "\t\toptional", "\t\t\td.CompD"],
    {},
    { "components.json": JSON.stringify({ d }) }
  );
  const file = uvlModel([
    "imports",
    "\tb",
    "\tc",
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tb.CompB",
    "\t\t\tc.CompC",
  ]);
  const engine = await new DerivationEngine({
    featureModel: file,
    components: { b, c },
  });
  const dirs = engine.input.codePath.filter((p) => p === path.join(d, "code"));
  assert.strictEqual(dirs.length, 1);
  assert.strictEqual(
    new Set(engine.input.codePath).size,
    engine.input.codePath.length
  );
});

test("addCodePath(main) puts the path first and ignores repeated ones", () => {
  const input = new LocalInput("base");
  input.addCodePath("x");
  input.addCodePath("main", true);
  input.addCodePath("x");
  assert.deepStrictEqual(input.codePath, ["main", "base", "x"]);
});

const twoComponents = async (codeA, codeB, product) => {
  const a = component(
    "a",
    ["features", "\tCompA", "\t\toptional", "\t\t\tfa"],
    codeA
  );
  const b = component(
    "b",
    ["features", "\tCompB", "\t\toptional", "\t\t\tfb"],
    codeB
  );
  const file = uvlModel([
    "imports",
    "\ta as a",
    "\tb as b",
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\ta.CompA",
    "\t\t\tb.CompB",
  ]);
  const engine = await new DerivationEngine({
    featureModel: file,
    components: { a, b },
  });
  await engine.generateProduct(`${TMP}/out`, { features: product });
  return (f) => readFile(`${TMP}/out/${f}`);
};

test("two components with the same file path: the second is appended to the first", async () => {
  const out = await twoComponents(
    { "same.txt": "from A\n" },
    { "same.txt": "from B\n" },
    ["a.fa", "b.fb"]
  );
  assert.strictEqual(out("same.txt"), "from A\nfrom B\n");
});

test("each component's template sees the features of its own alias", async () => {
  const out = await twoComponents(
    { "f.js": "/*% if (feature.a.fa) { */\nA on\n/*% } */\n" },
    { "g.js": "/*% if (feature.b.fb) { */\nB on\n/*% } */\n" },
    ["a.fa", "b.fb"]
  );
  assert.strictEqual(out("f.js").trim(), "A on");
  assert.strictEqual(out("g.js").trim(), "B on");
});

test("code insertion points of two components are filled in the order of the code paths", async () => {
  const main = "top\n/*→ p ←*/\nbottom\n";
  const frag = (t) => `/*→ p ←*/\n${t}\n/*→ p ←*/\n`;
  const a = component("a", ["features", "\tCompA"], {
    "x.cipmain.js": main,
    "x.cip.js": frag("a1"),
  });
  const b = component("b", ["features", "\tCompB"], { "x.cip.js": frag("b1") });
  const c = component("c", ["features", "\tCompC"], { "x.cip.js": frag("c1") });
  const file = uvlModel([
    "imports",
    "\ta",
    "\tb",
    "\tc",
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\ta.CompA",
    "\t\t\tb.CompB",
    "\t\t\tc.CompC",
  ]);
  const engine = await new DerivationEngine({
    featureModel: file,
    components: { a, b, c },
  });
  await engine.generateProduct(`${TMP}/out`, {});
  assert.strictEqual(readFile(`${TMP}/out/x.js`), "top\na1\nb1\nc1\nbottom\n");
});

test("a marker on the first line of the main file leaves no blank line", async () => {
  const frag = (t) => `/*→ p ←*/\n${t}\n/*→ p ←*/\n`;
  const a = component("a", ["features", "\tCompA"], {
    "x.cipmain.js": "/*→ p ←*/\n",
    "x.cip.js": frag("a1"),
  });
  const b = component("b", ["features", "\tCompB"], { "x.cip.js": frag("b1") });
  const file = uvlModel([
    "imports",
    "\ta",
    "\tb",
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\ta.CompA",
    "\t\t\tb.CompB",
  ]);
  const engine = await new DerivationEngine({
    featureModel: file,
    components: { a, b },
  });
  await engine.generateProduct(`${TMP}/out`, {});
  assert.strictEqual(readFile(`${TMP}/out/x.js`), "a1\nb1\n");
});

test("an imported root keeps the group it is written in", () => {
  const a = component("a", ["features", "\tCompA", "\t\toptional", "\t\t\tX"]);
  const b = component("b", ["features", "\tCompB"]);
  const fm = read(
    [
      "imports",
      "\ta as al",
      "\tb as bb",
      "features",
      "\tR",
      "\t\talternative",
      "\t\t\ta.CompA",
      "\t\t\tb.CompB",
    ],
    { a, b }
  );
  assert.strictEqual(fm.get("R").type.toLowerCase(), "alt");
  assert.throws(() => fm.completeFeatureSelection(["al.CompA", "bb.CompB"]));

  const mandatory = read(
    [
      "imports",
      "\ta as al",
      "features",
      "\tR",
      "\t\tmandatory",
      "\t\t\ta.CompA",
    ],
    { a }
  );
  assert.ok(mandatory.completeFeatureSelection(["R"]).includes("al.CompA"));
});

test("an attribute value that looks like a flag is not a flag", () => {
  const fm = read([
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tA {note 'x,abstract,y'}",
    "\t\t\tB {abstract true}",
    "\t\t\tC {hidden, abstract}",
  ]);
  assert.ok(!fm.get("A").abstract);
  assert.ok(!fm.get("B").abstract);
  assert.ok(fm.get("C").abstract && fm.get("C").hidden);
});

test("a negated implication does not add features", () => {
  const fm = read([
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tA",
    "\t\t\tB",
    "\t\t\tC",
    "constraints",
    "\t!(A => (B & C))",
  ]);
  assert.throws(() => fm.completeFeatureSelection(["A", "B", "C"]));
  assert.deepStrictEqual(fm.completeFeatureSelection(["A"]).sort(), ["A", "R"]);
});

test("rules that complete each other do not depend on their order", () => {
  const fm = read([
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tA",
    "\t\t\tB",
    "\t\t\tC",
    "constraints",
    "\tB => C",
    "\tA => B",
  ]);
  assert.deepStrictEqual(fm.completeFeatureSelection(["A"]).sort(), [
    "A",
    "B",
    "C",
    "R",
  ]);
});

test("an implication inside a disjunction still completes the selection", () => {
  const fm = read([
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tA",
    "\t\t\tB",
    "\t\t\tC",
    "constraints",
    "\t(A => B) | C",
  ]);
  assert.deepStrictEqual(fm.completeFeatureSelection(["A"]).sort(), [
    "A",
    "B",
    "R",
  ]);
});

test("getUVLImports gives the folder each import was resolved to", () => {
  const c = component("c", ["features", "\tCompC"]);
  const b = component(
    "b",
    ["imports", "\tc", "features", "\tCompB"],
    {},
    {
      "components.json": JSON.stringify({ c }),
    }
  );
  const model = uvlModel(["imports", "\tb", "features", "\tR"]);
  const imports = UVLFeatureModel.getUVLImports(model, { b });
  assert.deepStrictEqual(
    imports.map(({ name, dir }) => [name, dir]),
    [
      ["b", b],
      ["c", c],
    ]
  );
});

const tree = (extra = []) => [
  "features",
  "\tR",
  "\t\toptional",
  "\t\t\tA",
  "\t\t\tB",
  "\t\t\tC",
  "\t\t\tP",
  "\t\t\t\tmandatory",
  "\t\t\t\t\tX",
  ...extra,
];

test("rules are checked once the tree and the rules agree on the selection", () => {
  // `A => X` adds X, whose parent P then needs `P => B`, which satisfies `B | C`
  const fm = read([
    ...tree(),
    "constraints",
    "\tA => X",
    "\tP => B",
    "\tB | C",
  ]);
  assert.deepStrictEqual(fm.completeFeatureSelection(["A"]).sort(), [
    "A",
    "B",
    "P",
    "R",
    "X",
  ]);
});

test("a rule that is not met still fails", () => {
  const fm = read([...tree(), "constraints", "\tB | C"]);
  assert.throws(() => fm.completeFeatureSelection(["A"]), /not met/);
});

test("an implication in a disjunctive consequent completes, a plain disjunction does not", () => {
  const fm = read([
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tA",
    "\t\t\tB",
    "\t\t\tC",
    "\t\t\tD",
    "constraints",
    "\tA => ((B => C) | D)",
  ]);
  assert.deepStrictEqual(fm.completeFeatureSelection(["A", "B"]).sort(), [
    "A",
    "B",
    "C",
    "R",
  ]);
  const plain = read([
    "features",
    "\tR",
    "\t\toptional",
    "\t\t\tA",
    "\t\t\tB",
    "\t\t\tC",
    "constraints",
    "\tA => (B | C)",
  ]);
  assert.throws(() => plain.completeFeatureSelection(["A"]), /not met/);
});

test("the same feature with another case is one feature for the selection", () => {
  const fm = read([...tree(), "constraints", "\tA => X"]);
  assert.deepStrictEqual(
    fm.completeFeatureSelection(["a", "A", "R"]).sort(),
    ["A", "P", "R", "X"].sort()
  );
});

test("an exported exclusive-or keeps its meaning when it is read again", () => {
  const fm = FeatureModel.fromJson({
    featureModel: {
      struct: {
        name: "R",
        type: "and",
        features: [{ name: "A" }, { name: "B" }, { name: "C" }],
      },
      constraints: [
        {
          type: "alt",
          first: { type: "implies", first: "A", second: "B" },
          second: "C",
        },
      ],
    },
  });
  const again = read(fm.toUVL().split("\n"));
  assert.throws(() => fm.completeFeatureSelection(["A"]));
  assert.throws(() => again.completeFeatureSelection(["A"]));
});

test("groups of different kinds under one feature are rejected", () => {
  assert.throws(
    () =>
      read([
        "features",
        "\tR",
        "\t\talternative",
        "\t\t\tA",
        "\t\t\tB",
        "\t\toptional",
        "\t\t\tC",
      ]),
    /groups of different kinds/
  );
  // mandatory and optional children are both `and` with a flag
  read([
    "features",
    "\tR",
    "\t\tmandatory",
    "\t\t\tA",
    "\t\toptional",
    "\t\t\tB",
  ]);
});

test("a reference to a feature that is not the root of the component is an error", () => {
  const a = component("a", ["features", "\tCompA"]);
  assert.throws(
    () =>
      read(
        ["imports", "\ta", "features", "\tR", "\t\toptional", "\t\t\ta.Typo"],
        { a }
      ),
    /has no feature "Typo"/
  );
});

test("the components of a component do not change the map of the model", () => {
  const inner = component("inner", ["features", "\tInnerRoot"]);
  const other = component("other", ["features", "\tOtherRoot"]);
  const a = component(
    "a",
    [
      "imports",
      "\tx",
      "features",
      "\tCompA",
      "\t\toptional",
      "\t\t\tx.InnerRoot",
    ],
    {},
    {
      "components.json": JSON.stringify({ x: inner }),
    }
  );
  const components = { a, x: other };
  const fm = read(
    [
      "imports",
      "\ta",
      "\tx",
      "features",
      "\tR",
      "\t\toptional",
      "\t\t\ta.CompA",
      "\t\t\tx.OtherRoot",
    ],
    components
  );
  assert.deepStrictEqual(components, { a, x: other });
  assert.ok(fm.exists("OtherRoot"));
  assert.ok(fm.exists("InnerRoot"));
});
