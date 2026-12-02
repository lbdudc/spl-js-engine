export default class AnalysisReport {
  constructor(featureModel) {
    this.results = new Map();
    this.featureModel = featureModel;
  }

  addAnalysis(filePath, result) {
    this.results.set(filePath, result);
  }

  // the counts of all the files together
  short() {
    const total = { feature: {}, data: {} };
    for (const { feature, data } of this.results.values()) {
      addCounts(total.feature, feature);
      addCounts(total.data, data);
    }
    return total;
  }

  long() {
    return Object.fromEntries(this.results);
  }

  filesByFeature(aFeature) {
    return this.filesWith("feature", aFeature).map(([path]) => path);
  }

  filesByFeatureLong(aFeature, byCount) {
    const files = this.filesWith("feature", aFeature).map(([path, found]) => ({
      path,
      count: found.feature[aFeature],
    }));
    return sortedIf(files, byCount);
  }

  featuresByFile(path, byCount) {
    const found = this.results.get(path)?.feature || {};
    const features = Object.entries(found).map(([featureName, count]) => ({
      featureName,
      count,
    }));
    return sortedIf(features, byCount);
  }

  filesByData(aProperty) {
    return this.filesWith("data", aProperty).map(([path]) => path);
  }

  // the `[path, analysis]` of the files that use a feature (`kind` "feature") or a data property (`kind` "data")
  filesWith(kind, name) {
    return [...this.results].filter(([, found]) =>
      Object.hasOwn(found[kind], name)
    );
  }

  checkAnnotatedFeaturesConsistency() {
    const found = Object.keys(this.short().feature);
    const features = this.featureModel.featureList
      .map((featureName) => this.featureModel.get(featureName))
      .filter((feature) => !feature.abstract);
    const expected = features.map((feature) => feature.name);
    const expectedLeaves = features
      .filter((feature) => feature.features.length == 0)
      .map((feature) => feature.name);

    // features found in code but not in the feature model are errors
    const surplus = found.filter((f) => !expected.includes(f));
    // features of the feature model not found in the code are warnings
    const missing = expectedLeaves.filter((f) => !found.includes(f));

    return {
      surplus: {
        desc: "features found in code but not in feature model",
        values: surplus,
        count: surplus.length,
      },
      missing: {
        desc: "child features found in feature model but not in code",
        values: missing,
        count: missing.length,
      },
    };
  }

  checkAnnotatedDataConsistency(productData) {
    const found = Object.keys(this.short().data);
    const expected = propertyNames(productData.data);

    // data parameters found in code but not in the product spec are errors
    const surplus = found.filter((f) => !expected.includes(f));
    // data parameters of the product spec not found in the code are warnings
    const missing = expected.filter((f) => !found.includes(f));

    return {
      surplus,
      missing,
      errors: surplus.length,
      warnings: missing.length,
    };
  }

  listFeatures(byCount) {
    const features = Object.entries(this.short().feature).map(
      ([feature, count]) => ({
        feature,
        count,
        files: this.filesByFeatureLong(feature, byCount),
      })
    );
    return sortedIf(features, byCount);
  }

  listFiles(byCount) {
    const files = Object.entries(this.long()).map(([file, { feature }]) => ({
      file,
      count: Object.keys(feature).length,
      features: Object.entries(feature).map(([feature, count]) => ({
        feature,
        count,
      })),
    }));
    return sortedIf(files, byCount);
  }
}

const addCounts = (total, counts) => {
  for (const [name, count] of Object.entries(counts)) {
    total[name] = (Object.hasOwn(total, name) ? total[name] : 0) + count;
  }
};

const sortedIf = (list, byCount) =>
  byCount ? list.sort((a, b) => b.count - a.count) : list;

// `{ a: { b: 1 }, c: 2 }` -> ["a.b", "c"]
const propertyNames = (obj, prefix = "") =>
  Object.entries(obj ?? {}).flatMap(([name, value]) => {
    const path = prefix ? `${prefix}.${name}` : name;
    return typeof value == "object" ? propertyNames(value, path) : [path];
  });
