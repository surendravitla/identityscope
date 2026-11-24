// Browser-safe entry point: no Node APIs. Used by the CLI, the scheduled
// runner and the UI Development Kit builder.
export * from './types.js';
export { runReport, type RunOptions } from './engine.js';
export { parseDefinition, toYaml, validateDefinition, resolveParams, applyParams, DefinitionError } from './definition.js';
export { compileCondition, validateCondition, OPERATORS, isComparison } from './conditions.js';
export { DATASETS, fetchDataset, fieldsForAliases, type DatasetInfo, type FieldInfo } from './datasets.js';
export { discoverFields, pickOptions, type Discovery, type DiscoveredField, type PickOption } from './discover.js';
export { getPath, formatCell, labelFor } from './fields.js';
export { type Transport, type Request, type Response, assertReadOnly, pageList, pageSearch } from './transport.js';
export { HttpTransport, HttpError, normalizeBaseUrl, type HttpTransportOptions } from './http-transport.js';
export { toCsv, csvCell } from './output/csv.js';
export { toXlsx } from './output/xlsx.js';
export { toHtml, summaryText, escapeHtml } from './output/html.js';
export { builtinReports, findBuiltin, builtinSource } from '../reports/library.js';
