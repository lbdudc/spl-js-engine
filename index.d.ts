export interface Feature {
  name: string;
  type: string;
  features: Feature[];
  mandatory: boolean;
  abstract: boolean;
  hidden: boolean;
}

export class FeatureModel {
  constructor(name: string);
  name: string;
  featureList: string[];
  get(featureName: string): Feature;
  exists(featureName: string): boolean;
  toString(): string;
  validateFeatureModel(): void;
  completeFeatureSelection(namesOfSelectedFeatures: string[]): string[];
  toXml(): string;
  toUVL(): string;
  toJson(): unknown;
  static fromXml(xml: string): FeatureModel;
  static fromUVL(uvlFile: string, components?: Record<string, string>): FeatureModel;
  static fromJson(json: unknown): FeatureModel;
}

export interface ProductSpec {
  features?: string[];
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DerivationEngineDelimiter {
  extension: string[];
  /** One delimiter... */
  start?: string;
  end?: string;
  /** ...or several, for the same extensions. */
  delimiter?: { start: string; end: string }[];
}

export interface DerivationEngineConfig {
  ignore?: string[];
  delimiters?: DerivationEngineDelimiter[];
}

export interface DerivationEngineOptions {
  codePath?: string;
  zip?: unknown;
  featureModel?: string | object;
  config?: DerivationEngineConfig;
  extraJS?: string;
  modelTransformation?: string;
  verbose?: boolean;
  components?: Record<string, string> | null;
}

export class DerivationEngine {
  /** The constructor returns a promise of the engine: `await new DerivationEngine(...)`. */
  constructor(
    codePath: string | DerivationEngineOptions,
    featureModel?: string | object,
    config?: DerivationEngineConfig,
    extraJS?: string | null,
    modelTransformation?: string | null,
    verbose?: boolean,
    components?: Record<string, string> | null
  );
  /** Same arguments as the constructor, but a plain async factory. */
  static create(
    codePath: string | DerivationEngineOptions,
    featureModel?: string | object,
    config?: DerivationEngineConfig,
    extraJS?: string | null,
    modelTransformation?: string | null,
    verbose?: boolean,
    components?: Record<string, string> | null
  ): Promise<DerivationEngine>;
  featureModel: FeatureModel;
  generateProduct(outputPath: string, product?: ProductSpec): Promise<string>;
  generateZip(product?: ProductSpec, opts?: { verbose?: boolean }): Promise<unknown>;
  generate(product?: ProductSpec, opts?: { type?: "zip" | "local"; outputPath?: string; verbose?: boolean }): Promise<unknown>;
  analyseAnnotations(): Promise<unknown>;
}

export class TemplateEngine {
  constructor(delimiters?: { startDelimiter?: string; endDelimiter?: string }, extraJS?: string);
}

/** What the engine throws when a feature selection is not valid. */
export class FeatureSelectionError {
  constructor(message: string, featureSelection?: string[], previousException?: unknown);
  message: string;
  featureSelection?: string[];
  featureName?: string;
  featureType?: string;
  errorType?: string;
  toString(): string;
}

/** Splices the code of the `fragments` (`*.cip.*` files) into the markers of `main` (a `*.cipmain.*` file). */
export function spliceCip(options: { main: string; fragments: readonly string[]; start?: string; end?: string }): string;

export function readFile(path: string, bin?: boolean): string;
export function readJsonFromFile(path: string): unknown;
