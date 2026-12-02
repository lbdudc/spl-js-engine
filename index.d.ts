/** What `and`, `or`, `alt` and `xor` take: the name of a feature, its JSON, or a list of them. */
export type FeatureInput =
  | string
  | { name: string; [key: string]: unknown }
  | readonly FeatureInput[];

export interface Feature {
  name: string;
  type: string;
  features: Feature[];
  mandatory: boolean;
  abstract: boolean;
  hidden: boolean;
  /** Add children that are all optional (`and`), one or more of them (`or`) or exactly one (`alt`, `xor`). */
  and(features: FeatureInput): Feature | undefined;
  or(features: FeatureInput): Feature | undefined;
  alt(features: FeatureInput): Feature | undefined;
  xor(features: FeatureInput): Feature | undefined;
}

export class FeatureModel {
  constructor(name: string);
  and(features: FeatureInput): Feature | undefined;
  or(features: FeatureInput): Feature | undefined;
  alt(features: FeatureInput): Feature | undefined;
  xor(features: FeatureInput): Feature | undefined;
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
  static fromUVL(
    uvlFile: string,
    components?: Record<string, string>
  ): FeatureModel;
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

interface DerivationEngineBaseOptions {
  extraJS?: string;
  modelTransformation?: string;
  verbose?: boolean;
}

/** Options to derive from a folder. */
export interface DerivationEngineFolderOptions
  extends DerivationEngineBaseOptions {
  codePath?: string;
  /** Feature model as JSON or XML text (or object), or the path to a UVL file. */
  featureModel?: string | object;
  config?: DerivationEngineConfig;
  components?: Record<string, string> | null;
}

/** Options to derive from a ZIP: the paths are the ones of the files inside it. */
export interface DerivationEngineZipOptions
  extends DerivationEngineBaseOptions {
  zip: unknown;
  /** Default `code`. */
  codePath?: string;
  /** Default `model.xml`. */
  featureModel?: string;
  /** Name of the config file in the zip, default `config.json`. */
  config?: string;
  /** Default `extra.js`. */
  extraJS?: string;
  /** Default `transformation.js`. */
  modelTransformation?: string;
}

export type DerivationEngineOptions =
  | DerivationEngineFolderOptions
  | DerivationEngineZipOptions;

export interface DerivationEngine {
  featureModel: FeatureModel;
  generateProduct(outputPath: string, product?: ProductSpec): Promise<string>;
  generateZip(
    product?: ProductSpec,
    opts?: { verbose?: boolean }
  ): Promise<unknown>;
  generate(
    product?: ProductSpec,
    opts?: { type?: "zip" | "local"; outputPath?: string; verbose?: boolean }
  ): Promise<unknown>;
  analyseAnnotations(): Promise<unknown>;
}

type DerivationEnginePositional = [
  codePath: string,
  featureModel?: string | object,
  config?: DerivationEngineConfig,
  extraJS?: string | null,
  modelTransformation?: string | null,
  verbose?: boolean,
  components?: Record<string, string> | null
];

export interface DerivationEngineConstructor {
  /** `await new DerivationEngine(...)`: the constructor returns a promise of the engine. */
  new (options: DerivationEngineOptions): Promise<DerivationEngine>;
  new (...args: DerivationEnginePositional): Promise<DerivationEngine>;
  /** Same arguments as the constructor, but a plain async factory. */
  create(options: DerivationEngineOptions): Promise<DerivationEngine>;
  create(...args: DerivationEnginePositional): Promise<DerivationEngine>;
  fromFolder(options: DerivationEngineFolderOptions): Promise<DerivationEngine>;
  fromZip(options: DerivationEngineZipOptions): Promise<DerivationEngine>;
  readonly prototype: DerivationEngine;
}

export const DerivationEngine: DerivationEngineConstructor;

export interface Delimiter {
  start: string;
  end: string;
}

export interface Processor {
  process(text: string, extension: string, context?: unknown): string;
  process_cpi(
    text: string,
    extension: string,
    context: unknown,
    fragments: readonly string[]
  ): string;
}

export interface FileGenerator {
  filesToCreate(
    content: string,
    extension: string,
    fileName: string,
    basePath: string,
    context: unknown
  ): {
    fileContent: string;
    fileName: string;
    basePath: string;
    context: unknown;
  }[];
}

export interface Analyser {
  analyse(
    text: string,
    extension: string
  ): {
    feature: Record<string, number>;
    data: Record<string, number>;
  };
}

export class TemplateEngine {
  constructor(
    delimiters?: { startDelimiter?: string; endDelimiter?: string },
    extraJS?: string
  );
  createProcessor(
    features: Record<string, unknown>,
    data: Record<string, unknown>
  ): Processor;
  createFileGenerator(
    features: Record<string, unknown>,
    data: Record<string, unknown>
  ): FileGenerator;
  createAnalyser(): Analyser;
  addDelimiter(type: string, start: string, end: string): void;
  addDelimiters(type: string, delimiters: readonly Delimiter[]): void;
  appendDelimiter(type: string, start: string, end: string): void;
  delimiterFor(extension: string): unknown;
}

/** What the engine throws when a feature selection is not valid. */
export class FeatureSelectionError {
  constructor(
    message: string,
    featureSelection?: string[],
    previousException?: unknown
  );
  message: string;
  featureSelection?: string[];
  featureName?: string;
  featureType?: string;
  errorType?: string;
  toString(): string;
}

/** Splices the code of the `fragments` (`*.cip.*` files) into the markers of `main` (a `*.cipmain.*` file). */
export function spliceCip(options: {
  main: string;
  fragments: readonly string[];
  start?: string;
  end?: string;
}): string;

export function readFile(path: string, bin?: false): string;
export function readFile(path: string, bin: true): Buffer;
export function readFile(path: string, bin: boolean): string | Buffer;
export function readJsonFromFile(path: string): unknown;
