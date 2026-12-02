import path from "path";
import {
  UVLJavaScriptParser as Parser,
  FeatureModel as UVLParser,
} from "modular-uvl-parser";
import FeatureModelSPL from "./feature-model.js";
import Feature from "./feature.js";
import { readJsonFromFile } from "../file-utils.js";
import { toUVL } from "./uvl-writer.js";

/*
 * Reads a UVL file into a feature model.
 *
 * - A plain model only has its own features (`readGroups`).
 * - A modular model also imports components (`imports` + `components`, the folder of each one). The feature of a
 *   component that the model uses (`comp.Feature`) is read from the model of that component (`importComponentFeature`)
 *   and its features are named `alias.Feature`, where the alias is the `as` of the import or the namespace of the component.
 */

// UVL quotes names that are not plain identifiers: `"my-feature"`
const unquote = (text) => text.replace(/^"([^"]*)"$/, "$1");

// whether the attribute list `{abstract, hidden}` has the key without a value
const hasAttribute = (attributes, key) =>
  new RegExp(`[{,]\\s*${key}\\s*[,}]`).test(attributes);

const withAlias = (alias, name) => (alias != null ? `${alias}.${name}` : name);

const parseModel = (file) => new UVLParser(file).getFeatureModel();

// the `name [as alias]` entries of the imports of a parsed model
const importSpecs = (tree) => {
  const section = tree.imports();
  if (section === null) return [];
  return section.children
    .filter((line) => line instanceof Parser.ImportLineContext)
    .flatMap((line) => line.children)
    .map((spec) => ({
      name: spec.ns.getText().trim(),
      alias: spec.alias?.getText().trim() ?? null,
      from: spec.pp?.getText().trim() || "",
    }));
};

const namespaceOf = (tree) => {
  const namespace = tree.namespace();
  if (!(namespace instanceof Parser.NamespaceContext)) return null;
  const reference = namespace.children.findLast(
    (child) => child instanceof Parser.ReferenceContext
  );
  return reference?.getText() ?? null;
};

// how a group relates its features with their parent
const GROUP_KINDS = [
  [Parser.OrGroupContext, { type: "or", mandatory: false }],
  [Parser.AlternativeGroupContext, { type: "alt", mandatory: false }],
  [Parser.OptionalGroupContext, { type: "and", mandatory: false }],
  [Parser.MandatoryGroupContext, { type: "and", mandatory: true }],
];

const EXACTLY_ONE = /^\[\s*1\s*(\.\.\s*1\s*)?\]$/;

const groupKind = (group) => {
  if (group instanceof Parser.CardinalityGroupContext) {
    // `[1..1]` / `[1]` is an alternative; other ranges stay an or
    const exactlyOne = EXACTLY_ONE.test(group.CARDINALITY().getText());
    return { type: exactlyOne ? "alt" : "or", mandatory: false };
  }
  const kind = GROUP_KINDS.find(([Context]) => group instanceof Context);
  if (!kind) throw new Error(`Unsupported UVL group: ${group.getText()}`);
  return kind[1];
};

const featuresIn = (group) =>
  group.children
    .filter((spec) => spec instanceof Parser.GroupSpecContext)
    .flatMap((spec) => spec.children)
    .filter((child) => child instanceof Parser.FeatureContext);

const CONSTRAINT_TYPES = [
  [Parser.ImplicationConstraintContext, "imp"],
  [Parser.OrConstraintContext, "disj"],
  [Parser.NotConstraintContext, "not"],
  [Parser.AndConstraintContext, "conj"],
  [Parser.EquivalenceConstraintContext, "eq"],
];

const constraintType = (context) => {
  const type = CONSTRAINT_TYPES.find(([Context]) => context instanceof Context);
  if (!type) {
    throw new Error(`Unsupported UVL constraint: ${context.getText()}`);
  }
  return type[1];
};

export default class UVLFeatureModel {
  constructor(filePathUVL, components) {
    this.filePathUVL = filePathUVL;
    this.components = components;
    // the components already read: `{ import, alias }`
    this.imports = [];
    this.fm = null;
  }

  static toUVL(featureModel) {
    return toUVL(featureModel);
  }

  /** The imports of a model, and (when `components` is given) of the components it imports, depth first. */
  static getUVLImports(modelPath, components) {
    return importSpecs(parseModel(modelPath)).flatMap((spec) => {
      if (components == null) return [spec];

      const dir = components[spec.name];
      if (dir == null) {
        throw new Error(
          `The component "${spec.name}" is imported but is not in the components file`
        );
      }
      return [
        spec,
        ...UVLFeatureModel.getUVLImports(
          path.join(dir, "model.uvl"),
          components
        ),
      ];
    });
  }

  getUVLFeatureModel() {
    const tree = parseModel(this.filePathUVL);
    this.readRootFeature(tree);
    this.readConstraints(tree);
    return this.fm;
  }

  ///////////////
  // Features //
  ///////////////

  readRootFeature(tree) {
    const features = tree.features();
    if (features === null) return;

    const root = features.feature();
    this.fm = new FeatureModelSPL(unquote(root.getChild(0).getText()));
    this.readGroups(root.group(), this.fm, {
      imports: importSpecs(tree),
      alias: null,
    });
  }

  /**
   * `scope` is where the groups are written: the imports of that model and the alias of the component it is
   * (null for the model being read), which prefixes the names of its features.
   */
  readGroups(groups, parent, scope) {
    for (const group of groups) {
      const { type, mandatory } = groupKind(group);
      for (const featureContext of featuresIn(group)) {
        const reference = featureContext.getChild(0);
        if (reference.getChildCount() === 1) {
          this.readFeature(featureContext, parent, type, mandatory, scope);
        } else {
          this.importComponentFeature(reference, parent, scope);
        }
      }
    }
  }

  readFeature(context, parent, type, mandatory, scope) {
    const attributes = context.attributes()?.getText() || "";
    const feature = Feature.fromUVL(
      {
        disabled: false,
        mandatory,
        abstract: hasAttribute(attributes, "abstract"),
        hidden: hasAttribute(attributes, "hidden"),
        name: withAlias(scope.alias, unquote(context.getChild(0).getText())),
      },
      parent,
      type
    );
    this.readGroups(context.group(), feature, scope);
  }

  ///////////////////////////////
  // Components (modular UVL) //
  ///////////////////////////////

  /** `comp.Feature`: the feature `Feature`, root of the model of the component `comp`, as a child of `parent`. */
  importComponentFeature(reference, parent, scope) {
    const usedName = reference.getChild(0).getText().trim();
    const featureName = reference.getChild(2).getText().trim();

    for (const spec of scope.imports) {
      const dir = this.components[spec.name];
      if (dir == null) continue;

      const tree = parseModel(path.join(dir, "model.uvl"));
      const alias = spec.alias ?? namespaceOf(tree);
      const isUsed = spec.name === usedName || alias === usedName;
      if (!isUsed || this.isImported(usedName)) continue;

      this.imports.push({ import: spec.name, alias });
      this.addNestedComponents(dir, tree);
      this.readComponentRoot(tree, featureName, alias, parent);
    }
  }

  isImported(name) {
    return this.imports.some((i) => i.import === name || i.alias === name);
  }

  // a component that imports others brings the folders of them in its `components.json`
  addNestedComponents(dir, tree) {
    if (tree.imports() === null) return;

    const file = path.join(dir, "components.json");
    try {
      Object.assign(this.components, readJsonFromFile(file));
    } catch (error) {
      throw new Error(
        `Error reading the JSON file '${file}': ${error.message ?? error}`
      );
    }
  }

  readComponentRoot(tree, featureName, alias, parent) {
    const features = tree.features();
    if (features === null) return;

    const root = features.feature();
    if (root.getChild(0).getText() !== featureName) return;

    const feature = Feature.fromUVL(
      {
        disabled: false,
        mandatory: false,
        name: withAlias(alias, featureName),
      },
      parent,
      "and"
    );
    this.readGroups(root.group(), feature, {
      imports: importSpecs(tree),
      alias,
    });
    this.readConstraints(tree);
  }

  /////////////////
  // Constraints //
  /////////////////

  readConstraints(tree) {
    const section = tree.constraints();
    if (section === null) return;

    section.children
      .filter((line) => line instanceof Parser.ConstraintLineContext)
      .flatMap((line) => line.children)
      .filter((context) => context instanceof Parser.ConstraintContext)
      .forEach((context) =>
        this.fm.constraintSet.fromUVL(this.constraintToJson(context))
      );
  }

  constraintToJson(context) {
    // `(a & b)` is what is inside
    if (context instanceof Parser.ParenthesisConstraintContext) {
      return this.constraintToJson(context.getChild(1));
    }
    if (context instanceof Parser.LiteralConstraintContext) {
      return { name: "var", val: this.referencedFeature(context.getText()) };
    }

    // `!a` has its operand after the operator, binary ones on each side
    const operands =
      context instanceof Parser.NotConstraintContext ? [1] : [0, 2];
    return {
      name: constraintType(context),
      children: operands.map((index) =>
        this.constraintToJson(context.getChild(index))
      ),
    };
  }

  // `comp.A` through the name of an imported component is the feature `A`; any other prefix stays: `alias.A`
  referencedFeature(text) {
    const parts = unquote(text).split(".");
    if (parts.length === 1) return parts[0];

    const [owner, name] = parts.slice(-2);
    const isComponentName = this.imports.some((i) => i.import === owner);
    return isComponentName ? name : `${owner}.${name}`;
  }
}
