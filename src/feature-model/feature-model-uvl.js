import { UVLJavaScriptParser, FeatureModel } from "modular-uvl-parser";
import FeatureModelSPL from "./feature-model.js";
import Feature from "./feature.js";
import { readJsonFromFile } from "../file-utils.js";
import TYPE from "./feature-type.js";

// `"my-feature"`: UVL writes the names that are not plain identifiers between double quotes; the quotes are not part of the name
const unquote = (text) => text.replace(/^"([^"]*)"$/, "$1");

export default class UVLFeatureModel {
  constructor(filePathUVL, components) {
    this.components = components;
    this.filePathUVL = filePathUVL;
    this.imports = [];
    this.fm = null;
  }

  // `{abstract, hidden}`: whether the attribute list has that key on its own (no value)
  static hasAttribute(attributes, key) {
    return new RegExp(`[{,]\\s*${key}\\s*[,}]`).test(attributes);
  }

  static getAliasImport(childImport) {
    let aliasChildImport = null;
    if (childImport.alias !== null) {
      aliasChildImport = childImport.alias.getText().trim();
    }
    return aliasChildImport;
  }

  static getUVLImports(featureModel, components) {
    let paths = [];
    const fm = new FeatureModel(featureModel);
    const tree = fm.getFeatureModel();
    const listImports = tree.imports();
    if (listImports !== null) {
      listImports.children.forEach((childImport) => {
        if (childImport instanceof UVLJavaScriptParser.ImportLineContext) {
          childImport.children.forEach((childImportLine) => {
            let nameChildImport = childImportLine.ns.getText().trim();
            let aliasChildImport =
              UVLFeatureModel.getAliasImport(childImportLine);
            let fromChildImport = childImportLine.pp?.getText().trim() || "";
            paths.push({
              name: nameChildImport,
              alias: aliasChildImport,
              from: fromChildImport,
            });
            if (components != null) {
              let codePathImport = components[nameChildImport];
              if (codePathImport == null) {
                throw new Error(
                  `The component "${nameChildImport}" is imported but is not in the components file`
                );
              }
              childImport = UVLFeatureModel.getUVLImports(
                codePathImport + "/model.uvl",
                components
              );
              paths =
                childImport.length > 0 ? paths.concat(childImport) : paths;
            }
          });
        }
      });
    }
    return paths;
  }

  getUVLFeatureModel() {
    /*Main function*/
    const featureModel = new FeatureModel(this.filePathUVL);
    const tree = featureModel.getFeatureModel();
    this.getUVLFeature(tree);
    this.getUVLConstraints(tree);
    return this.fm;
  }

  getUVLFeature(tree) {
    const listFeatures = tree.features();
    const listImports = tree.imports();
    if (listFeatures !== null) {
      const feature = listFeatures.feature();
      this.fm = new FeatureModelSPL(unquote(feature.getChild(0).getText()));
      this.getUVLFeatureChildren(feature.group(), this.fm, listImports, null);
    }
  }

  getNamespace(tree) {
    const namespace = tree.namespace();
    let name = null;
    if (namespace instanceof UVLJavaScriptParser.NamespaceContext) {
      namespace.children.forEach((child) => {
        if (child instanceof UVLJavaScriptParser.ReferenceContext) {
          name = child.getText();
          return true;
        }
      });
    }
    return name;
  }

  getContextType(group) {
    let type = "";
    switch (true) {
      case group instanceof UVLJavaScriptParser.OrGroupContext:
        type = "or";
        break;
      case group instanceof UVLJavaScriptParser.AlternativeGroupContext:
        type = "alt";
        break;
      case group instanceof UVLJavaScriptParser.OptionalGroupContext:
        type = "optional";
        break;
      case group instanceof UVLJavaScriptParser.MandatoryGroupContext:
        type = "mandatory";
        break;
      case group instanceof UVLJavaScriptParser.CardinalityGroupContext:
        // `[1..1]` (or `[1]`) is exactly one of them: an alternative. The other ranges have no equivalent here: they stay an or
        type = /^\[\s*1\s*(\.\.\s*1\s*)?\]$/.test(group.CARDINALITY().getText())
          ? "alt"
          : "or";
        break;
      default:
        console.log("Tipo de variable desconocido");
    }
    return type;
  }

  getUVLFeatureChildren(group, parent, listImports, aliasImport) {
    group.forEach((f1) => {
      const typeChild = this.getContextType(f1);
      const typeFinal =
        typeChild == "mandatory" || typeChild == "optional" ? "and" : typeChild;
      f1.children.forEach((groupSpec) => {
        if (groupSpec instanceof UVLJavaScriptParser.GroupSpecContext) {
          groupSpec.children.forEach((featureContext) => {
            if (featureContext instanceof UVLJavaScriptParser.FeatureContext) {
              const referenceContext = featureContext.getChild(0);
              if (referenceContext.getChildCount() == 1) {
                const _group = featureContext.group();
                const attributes = featureContext.attributes()?.getText() || "";
                let newFeature = {
                  disabled: false,
                  mandatory: typeChild == "mandatory" ? true : false,
                  abstract: UVLFeatureModel.hasAttribute(
                    attributes,
                    "abstract"
                  ),
                  hidden: UVLFeatureModel.hasAttribute(attributes, "hidden"),
                  name:
                    aliasImport != null
                      ? aliasImport + "." + unquote(referenceContext.getText())
                      : unquote(referenceContext.getText()),
                };
                const _feature = Feature.fromUVL(newFeature, parent, typeFinal);
                this.getUVLFeatureChildren(
                  _group,
                  _feature,
                  listImports,
                  aliasImport
                );
              } else {
                let nameImport = referenceContext.getChild(0).getText().trim();
                let nameFeature = referenceContext.getChild(2).getText().trim();
                this.getUVLImport(listImports, nameImport, nameFeature, parent);
              }
            }
          });
        }
      });
    });
  }

  getUVLImport(listImports, nameImport, nameFeature, parent) {
    if (listImports !== null) {
      listImports.children.forEach((childImport) => {
        if (childImport instanceof UVLJavaScriptParser.ImportLineContext) {
          childImport.children.forEach((childImportLine) => {
            let nameChildImport = childImportLine.ns.getText().trim();
            let aliasChildImport =
              UVLFeatureModel.getAliasImport(childImportLine);
            let codePathImport = this.components[nameChildImport];
            if (codePathImport == null) {
              return;
            }
            const fm_ = new FeatureModel(codePathImport + "/model.uvl");
            const tree_import = fm_.getFeatureModel();
            let namespaceImport = this.getNamespace(tree_import);
            let aliasImport =
              aliasChildImport != null
                ? aliasChildImport
                : namespaceImport != null
                ? namespaceImport
                : null;
            if (nameChildImport == nameImport || aliasImport == nameImport) {
              if (
                this.imports.some(
                  (importObj) =>
                    importObj.import === nameImport ||
                    importObj.alias === nameImport
                )
              ) {
                return;
              } else {
                this.imports.push({
                  import: nameChildImport,
                  alias: aliasImport,
                });
              }
              const _listFeatures = tree_import.features();
              const _listImports = tree_import.imports();
              if (_listImports !== null) {
                try {
                  let comp = readJsonFromFile(
                    codePathImport + "/components.json"
                  );
                  if (comp) {
                    Object.assign(this.components, comp);
                  }
                } catch (error) {
                  throw new Error(
                    `Error reading the JSON file '${codePathImport}/components.json': ${
                      error.message ?? error
                    }`
                  );
                }
              }
              if (_listFeatures !== null) {
                const feature = _listFeatures.feature();
                let group = feature.group();
                let _feature = null;
                if (feature.getChild(0).getText() == nameFeature) {
                  let newFeature = {
                    disabled: false,
                    mandatory: false,
                    name:
                      aliasImport != null
                        ? aliasImport + "." + nameFeature
                        : nameFeature,
                  };
                  _feature = Feature.fromUVL(newFeature, parent, "and");
                  this.getUVLFeatureChildren(
                    group,
                    _feature,
                    _listImports,
                    aliasImport
                  );
                  this.getUVLConstraints(tree_import);
                }
              }
            }
          });
        }
      });
    }
  }

  getConstraintType(contraintContext) {
    let type = "";
    switch (true) {
      case contraintContext instanceof
        UVLJavaScriptParser.ImplicationConstraintContext:
        type = "imp";
        break;
      case contraintContext instanceof UVLJavaScriptParser.OrConstraintContext:
        type = "disj";
        break;
      //case contraintContext instanceof UVLJavaScriptParser.ParenthesisConstraintContext:
      //  type = 'and'
      //  break;
      case contraintContext instanceof UVLJavaScriptParser.NotConstraintContext:
        type = "not";
        break;
      case contraintContext instanceof UVLJavaScriptParser.AndConstraintContext:
        type = "conj";
        break;
      case contraintContext instanceof
        UVLJavaScriptParser.EquivalenceConstraintContext:
        type = "eq";
        break;
      default:
        throw new Error(
          `Unsupported UVL constraint: ${contraintContext.getText()}`
        );
    }
    return type;
  }

  processDetailConstraints(constraint) {
    let textParts = unquote(constraint.getText()).split(".");
    if (textParts.length > 1) {
      textParts = this.imports.some(
        (importObj) => importObj.import === textParts[textParts.length - 2]
      )
        ? textParts[textParts.length - 1]
        : textParts.slice(-2).join(".");
    } else {
      textParts = textParts[textParts.length - 1];
    }
    return textParts;
  }

  getUVLDetailConstraints(constraintContext) {
    // `(a & b)`: what is between the parentheses, as it is
    if (
      constraintContext instanceof
      UVLJavaScriptParser.ParenthesisConstraintContext
    ) {
      return this.getUVLDetailConstraints(constraintContext.getChild(1));
    }
    if (
      constraintContext instanceof UVLJavaScriptParser.LiteralConstraintContext
    ) {
      return {
        name: "var",
        val: this.processDetailConstraints(constraintContext),
      };
    }
    const type = this.getConstraintType(constraintContext);
    // `!a` has its operand after the operator; the binary ones have one on each side of it
    const operands =
      constraintContext instanceof UVLJavaScriptParser.NotConstraintContext
        ? [1]
        : [0, 2];
    return {
      name: type,
      children: operands.map((index) =>
        this.getUVLDetailConstraints(constraintContext.getChild(index))
      ),
    };
  }

  getUVLConstraints(tree) {
    const listContrains = tree.constraints();
    if (listContrains !== null) {
      listContrains.children.forEach((contraint) => {
        if (contraint instanceof UVLJavaScriptParser.ConstraintLineContext) {
          contraint.children.forEach((contraintContext) => {
            if (
              contraintContext instanceof UVLJavaScriptParser.ConstraintContext
            ) {
              let newContraint = this.getUVLDetailConstraints(contraintContext);
              this.fm.constraintSet.fromUVL(newContraint);
            }
          });
        }
      });
    }
  }

  static toUVL(featureModel) {
    let uvlModel = null;
    uvlModel =
      UVLFeatureModel.readFeatures(featureModel, "features", 0) +
      UVLFeatureModel.readConstraints(featureModel);
    return uvlModel;
  }

  static readFeatures(feature, result, tabCount) {
    tabCount += 1;
    result +=
      "\n" +
      "\t".repeat(tabCount) +
      this.uvlName(feature.name.trim()) +
      this.readAttributes(feature);
    tabCount += 1;
    let mandatory = false;
    let relationName = null;
    feature.features.forEach((featureNode, index) => {
      if (
        featureNode.mandatory & !mandatory ||
        !featureNode.mandatory & mandatory ||
        index === 0
      ) {
        relationName = this.serializeType(feature.type, featureNode.mandatory);
        if (relationName !== "") {
          result += "\n" + "\t".repeat(tabCount) + relationName;
        }
      }
      mandatory = featureNode.mandatory;
      result = this.readFeatures(featureNode, result, tabCount);
    });
    return result;
  }

  static readAttributes(feature) {
    const attributes = [];
    if (feature.abstract) attributes.push("abstract");
    if (feature.hidden) attributes.push("hidden");
    return attributes.length > 0 ? ` {${attributes.join(", ")}}` : "";
  }

  static serializeType(type, mandatory) {
    let result = "";
    if (mandatory) {
      result = "mandatory";
    } else if (type == TYPE.ALT) {
      result = "alternative";
    } else if (type == TYPE.AND) {
      result = "optional";
    } else if (type == TYPE.OR) {
      result = "or";
    } else if (type == TYPE.FEATURE) {
      result = "";
    }
    return result;
  }

  static readConstraints(featureModel) {
    let result = "";
    const constraints = featureModel.constraintSet.constraints;
    if (constraints && constraints.length > 0) {
      result = "constraints";
      constraints.forEach((constraint) => {
        const constraintText = this.serializeConstraint(constraint);
        result += "\n\t" + constraintText;
      });
    }
    return result == "" ? "" : "\n" + result;
  }

  static serializeConstraint(ctc) {
    if (ctc.feature !== undefined) return UVLFeatureModel.uvlName(ctc.feature);
    if (ctc.constraint !== undefined) {
      return "!" + UVLFeatureModel.serializeConstraint(ctc.constraint);
    }
    const first = UVLFeatureModel.serializeConstraint(ctc.first);
    const second = UVLFeatureModel.serializeConstraint(ctc.second);
    // UVL has no exclusive or
    if (ctc.type === "alt")
      return `((${first} | ${second}) & !(${first} & ${second}))`;
    const symbol = { and: "&", or: "|" }[ctc.type] ?? ctc.symbol;
    return `(${first} ${symbol} ${second})`;
  }

  // a name as UVL writes it: plain when it can be, else between double quotes
  static uvlName(name) {
    return /^[A-Za-z][A-Za-z0-9_.]*$/.test(name) ? name : `"${name}"`;
  }
}
