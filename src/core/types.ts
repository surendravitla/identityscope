/**
 * Report definition format.
 *
 * A report reads one base dataset from ISC, optionally expands a nested list
 * (one row per account, per access item, ...), joins other datasets by key,
 * filters, and projects columns. Everything is declarative so definitions can
 * be stored as YAML, shared, reviewed and edited in the visual builder.
 */

export type DatasetName =
  | 'identityProfiles'
  | 'identities'
  | 'accounts'
  | 'entitlements'
  | 'sources'
  | 'roles'
  | 'accessProfiles'
  | 'events'
  | 'accountActivities'
  | 'campaigns'
  | 'certificationItems'
  | 'sourceAccountCounts'
  | 'provisioningRetries'
  | 'workflowFailures'
  | 'unusedAccess'
  | 'accessRequests';

export type Operator =
  | 'eq'
  | 'ne'
  | 'in'
  | 'notIn'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'matches'
  | 'exists'
  | 'missing'
  | 'isTrue'
  | 'isFalse'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'olderThanDays'
  | 'newerThanDays';

export interface Comparison {
  field: string;
  op: Operator;
  value?: unknown;
  /** String comparisons ignore case unless this is set to false. */
  ignoreCase?: boolean;
  /** A parameter name: this comparison applies only while that parameter has no value (a default rule that a choice replaces). */
  unless?: string;
}

export type Condition =
  | Comparison
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export interface SourceSpec {
  dataset: DatasetName;
  /** Alias used in field paths. Defaults to the dataset's singular name, e.g. "identity". */
  as?: string;
  /**
   * Search query (search-based datasets only), e.g. `attributes.cloudLifecycleState:inactive`.
   * A list is joined with AND; parts that use an unset optional parameter are left out.
   */
  query?: string | string[];
  /**
   * API filter (list-based datasets only), e.g. `uncorrelated eq true`.
   * A list is joined with "and"; parts that use an unset optional parameter are left out.
   */
  filter?: string | string[];
  /** Dataset specific options, e.g. `campaignFilter` for certificationItems. */
  options?: Record<string, unknown>;
}

export interface ExpandSpec {
  /** Path to a list inside the base row, e.g. `identity.accounts`. */
  path: string;
  /** Alias for each element, e.g. `account`. */
  as: string;
  /** Keep only elements matching this condition. */
  where?: Condition;
  /** Keep base rows whose list is empty (with the alias set to null). Default false. */
  keepEmpty?: boolean;
}

export interface JoinSpec extends SourceSpec {
  as: string;
  on: {
    /** Path in the current row, e.g. `account.source.id`. */
    field: string;
    /** Path in the joined dataset's documents, e.g. `id`. */
    equals: string;
  };
  /** Drop rows without a match (inner join). Default false (left join). */
  required?: boolean;
}

export interface GroupSpec {
  /** Field paths to group by, e.g. `account.sourceName`. */
  by: string[];
  /** Heading of the count column. Default "Count". */
  countLabel?: string;
  /** Only keep groups with at least this many rows (for example 2 to find duplicates). */
  minCount?: number;
}

export type ColumnFormat = 'text' | 'date' | 'datetime' | 'daysAgo' | 'boolean' | 'list' | 'count' | 'number' | 'json';

export interface ColumnSpec {
  field: string;
  label?: string;
  format?: ColumnFormat;
  /** Shown when the value is empty. */
  default?: string;
}

/** Things the report screen can offer as a drop-down; the value passed is the ID. */
export type PickKind = 'sources' | 'roles' | 'accessProfiles' | 'lifecycleStates';

export interface ParamSpec {
  type: 'string' | 'number' | 'boolean' | 'list';
  description?: string;
  default?: unknown;
  required?: boolean;
  /** Offer a drop-down of these tenant objects (IDs as values). With type "list", several can be picked. */
  pick?: PickKind;
  /** Offer a fixed drop-down of these values. */
  options?: string[];
  /** With a pick list: keep the names of what is picked in place of the IDs, for data that only has names. */
  pickValue?: 'name';
  /** What an empty pick list says. Default: "All (pick to narrow)". */
  placeholder?: string;
}

export interface ReportDefinition {
  id: string;
  name: string;
  description?: string;
  category?: string;
  /** Free-form tags used in the library view, e.g. `audit`, `sox`. */
  tags?: string[];
  params?: Record<string, ParamSpec>;
  from: SourceSpec;
  /** Filter applied to base rows, before expand and joins. */
  where?: Condition;
  expand?: ExpandSpec;
  joins?: JoinSpec[];
  /** Filter applied to final rows, after expand and joins. */
  filter?: Condition;
  /**
   * Summarize instead of listing: one row per distinct combination of the
   * `by` fields, with a count. Columns then only label and format those fields.
   */
  group?: GroupSpec;
  columns: ColumnSpec[];
  /** Field paths; prefix with "-" for descending. */
  sort?: string[];
  limit?: number;
}

export type Cell = string | number | boolean | null;

export interface ReportResult {
  definition: ReportDefinition;
  params: Record<string, unknown>;
  columns: { field: string; label: string; format: ColumnFormat }[];
  rows: Cell[][];
  generatedAt: string;
  tenant?: string;
  stats: {
    fetched: Record<string, number>;
    rows: number;
    truncated: boolean;
    durationMs: number;
  };
  warnings: string[];
  /** Restriction applied by the runner (for example an application owner's scope). */
  scope?: Condition;
}
