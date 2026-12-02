import TYPE from "./feature-type.js";

// the UVL keyword of the children of a feature, by the type of the feature
const RELATION = {
  [TYPE.ALT]: "alternative",
  [TYPE.AND]: "optional",
  [TYPE.OR]: "or",
};

// plain when it can be, else in double quotes
export const uvlName = (name) =>
  /^[A-Za-z][A-Za-z0-9_.]*$/.test(name) ? name : `"${name}"`;

export function toUVL(featureModel) {
  return [
    "features",
    ...featureLines(featureModel, 1),
    ...constraintLines(featureModel),
  ].join("\n");
}

/**
 * UVL puts a relation keyword under the feature and its children under the keyword:
 *
 *   Root            <- depth
 *     mandatory     <- depth + 1
 *       A           <- depth + 2
 */
function featureLines(feature, depth) {
  const lines = [
    "\t".repeat(depth) + uvlName(feature.name.trim()) + attributes(feature),
  ];

  feature.features.forEach((child, index) => {
    const startsGroup =
      index === 0 ||
      Boolean(child.mandatory) !==
        Boolean(feature.features[index - 1].mandatory);
    const relation = child.mandatory ? "mandatory" : RELATION[feature.type];
    if (startsGroup && relation) lines.push("\t".repeat(depth + 1) + relation);

    lines.push(...featureLines(child, depth + 2));
  });
  return lines;
}

function attributes(feature) {
  const names = ["abstract", "hidden"].filter((name) => feature[name]);
  return names.length > 0 ? ` {${names.join(", ")}}` : "";
}

function constraintLines(featureModel) {
  const constraints = featureModel.constraintSet.constraints;
  if (!constraints?.length) return [];
  return ["constraints", ...constraints.map((c) => "\t" + constraintText(c))];
}

function constraintText(constraint) {
  if (constraint.feature !== undefined) return uvlName(constraint.feature);
  if (constraint.constraint !== undefined) {
    return "!" + constraintText(constraint.constraint);
  }

  const first = constraintText(constraint.first);
  const second = constraintText(constraint.second);
  // UVL has no xor
  if (constraint.type === "alt") {
    return `((${first} | ${second}) & !(${first} & ${second}))`;
  }
  const symbol = { and: "&", or: "|" }[constraint.type] ?? constraint.symbol;
  return `(${first} ${symbol} ${second})`;
}
