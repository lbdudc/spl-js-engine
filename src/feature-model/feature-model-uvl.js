import fs from "fs";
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

// whether the attribute list `{abstract, hidden}` has the key without a value (`{abstract true}` or `{note 'x'}` do not)
const hasAttribute = (attributes, key) =>
  (attributes?.children ?? []).some((attribute) => {
    const entry = attribute.children?.[0];
    return (
      entry instanceof Parser.ValueAttributeContext &&
      entry.key().getText().trim() === key &&
      entry.value() === null
    );
  });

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
const AT_LEAST_ONE = /^\[\s*1\s*\.\.\s*\*\s*\]$/;

const groupKind = (group) => {
  if (group instanceof Parser.CardinalityGroupContext) {
    // `[1..1]` / `[1]` is an alternative and `[1..*]` an or; the engine cannot represent other bounds
    const bounds = group.CARDINALITY().getText();
    if (EXACTLY_ONE.test(bounds)) return { type: "alt", mandatory: false };
    if (AT_LEAST_ONE.test(bounds)) return { type: "or", mandatory: false };
    throw new Error(`Unsupported UVL group cardinality: ${bounds}`);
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

// the folders of the components a component imports, in its own `components.json` (none when it has no file)
const componentsOf = (dir) => {
  const file = path.join(dir, "components.json");
  return fs.existsSync(file) ? readJsonFromFile(file) : {};
};

export default class UVLFeatureModel {
  constructor(filePathUVL, components) {
    this.filePathUVL = filePathUVL;
    this.components = components;
    // the components already read: `{ import, alias }`
    this.imports = [];
    // the folders the components gave, for an import the model has no folder for
    this.discovered = {};
    this.fm = null;
  }

  static toUVL(featureModel) {
    return toUVL(featureModel);
  }

  /**
   * The imports of a model, and (when `components` is given) of the components it imports, depth first; each one
   * with the `dir` it was resolved to (through the `components.json` of the component that imports it).
   */
  static getUVLImports(modelPath, components, discovered = {}) {
    return importSpecs(parseModel(modelPath)).flatMap((spec) => {
      if (components == null) return [spec];

      // the map of the model first; else a folder a component already gave
      const dir = components[spec.name] ?? discovered[spec.name];
      if (dir == null) {
        throw new Error(
          `The component "${spec.name}" is imported but is not in the components file`
        );
      }
      const own = componentsOf(dir);
      Object.entries(own).forEach(([name, folder]) => {
        discovered[name] ??= folder;
      });
      return [
        { ...spec, dir },
        ...UVLFeatureModel.getUVLImports(
          path.join(dir, "model.uvl"),
          { ...components, ...own },
          discovered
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
      components: this.components,
    });
  }

  /**
   * `scope` is where the groups are written: the imports of that model and the alias of the component it is
   * (null for the model being read), which prefixes the names of its features.
   */
  readGroups(groups, parent, scope) {
    // a feature has one relation for its children (and, or, alt) and each child can be mandatory
    const kinds = groups.map(groupKind);
    if (new Set(kinds.map((k) => k.type)).size > 1) {
      throw new Error(
        `The feature "${parent.name}" has groups of different kinds, which the engine cannot represent`
      );
    }
    for (const [index, group] of groups.entries()) {
      const { type, mandatory } = kinds[index];
      for (const featureContext of featuresIn(group)) {
        const reference = featureContext.getChild(0);
        if (reference.getChildCount() === 1) {
          this.readFeature(featureContext, parent, type, mandatory, scope);
        } else {
          this.importComponentFeature(reference, parent, scope, {
            type,
            mandatory,
          });
        }
      }
    }
  }

  readFeature(context, parent, type, mandatory, scope) {
    const attributes = context.attributes();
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
  importComponentFeature(reference, parent, scope, group) {
    const usedName = reference.getChild(0).getText().trim();
    const featureName = reference.getChild(2).getText().trim();

    for (const spec of scope.imports) {
      const dir = scope.components[spec.name] ?? this.discovered[spec.name];
      if (dir == null) continue;

      const tree = parseModel(path.join(dir, "model.uvl"));
      const alias = spec.alias ?? namespaceOf(tree);
      const isUsed = spec.name === usedName || alias === usedName;
      // a component is read once, whichever scope or name reaches it
      if (!isUsed || this.imports.some((i) => i.dir === dir)) continue;

      this.imports.push({ import: spec.name, alias, dir });
      this.readComponentRoot(
        tree,
        featureName,
        alias,
        parent,
        group,
        this.nestedComponents(dir, tree, scope.components)
      );
    }
  }

  // a component that imports others brings the folders of them in its `components.json`: they are the ones of its
  // own scope, the map of the model that imports it stays as it is
  nestedComponents(dir, tree, components) {
    if (tree.imports() === null) return components;

    const file = path.join(dir, "components.json");
    try {
      const own = readJsonFromFile(file);
      Object.entries(own).forEach(([name, folder]) => {
        this.discovered[name] ??= folder;
      });
      return { ...components, ...own };
    } catch (error) {
      throw new Error(
        `Error reading the JSON file '${file}': ${error.message ?? error}`
      );
    }
  }

  readComponentRoot(tree, featureName, alias, parent, group, components) {
    const features = tree.features();
    if (features === null) return;

    const root = features.feature();
    if (root.getChild(0).getText() !== featureName) {
      throw new Error(
        `The component "${alias}" has no feature "${featureName}" as its root`
      );
    }

    const feature = Feature.fromUVL(
      {
        disabled: false,
        mandatory: group.mandatory,
        name: withAlias(alias, featureName),
      },
      parent,
      group.type
    );
    this.readGroups(root.group(), feature, {
      imports: importSpecs(tree),
      alias,
      components,
    });
    this.readConstraints(tree, alias);
  }

  /////////////////
  // Constraints //
  /////////////////

  // `alias` is the one of the component the constraints are written in (null for the model being read)
  readConstraints(tree, alias = null) {
    const section = tree.constraints();
    if (section === null) return;

    section.children
      .filter((line) => line instanceof Parser.ConstraintLineContext)
      .flatMap((line) => line.children)
      .filter((context) => context instanceof Parser.ConstraintContext)
      .forEach((context) =>
        this.fm.constraintSet.fromUVL(this.constraintToJson(context, alias))
      );
  }

  constraintToJson(context, alias) {
    // `(a & b)` is what is inside
    if (context instanceof Parser.ParenthesisConstraintContext) {
      return this.constraintToJson(context.getChild(1), alias);
    }
    if (context instanceof Parser.LiteralConstraintContext) {
      return {
        name: "var",
        val: this.referencedFeature(context.getText(), alias),
      };
    }

    // `!a` has its operand after the operator, binary ones on each side
    const operands =
      context instanceof Parser.NotConstraintContext ? [1] : [0, 2];
    return {
      name: constraintType(context),
      children: operands.map((index) =>
        this.constraintToJson(context.getChild(index), alias)
      ),
    };
  }

  // the name a feature was registered with: `A` in a component is `alias.A`, and `comp.A` through the name or the
  // alias of an imported component is `alias.A` too; any other name stays as it is
  referencedFeature(text, alias) {
    const parts = unquote(text).split(".");
    if (parts.length === 1) return withAlias(alias, parts[0]);

    // `a.b.X`: the component is the one right before the name
    const name = parts.pop();
    const owner = parts.pop();
    const imported = this.imports.find(
      (i) => i.import === owner || i.alias === owner
    );
    return imported ? withAlias(imported.alias, name) : `${owner}.${name}`;
  }
}
