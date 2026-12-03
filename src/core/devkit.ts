/**
 * Developer toolkit: helpers for people who configure connectors and write transforms, workflows and rules.
 * Everything here reads from ISC or works on text the person pastes. Nothing is created or changed in ISC:
 * what a builder produces is text to copy.
 */
import { transformInWords, workflowNodes, type FlowNode } from './architecture.js';
import { pageList, type Transport } from './transport.js';

const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
const reason = (e: unknown) => ((e as { status?: number }).status === 403 ? 'no permission' : (e as { status?: number }).status === 404 ? 'not found' : 'ISC returned an error');

// ---------- Explain this: a pasted transform or workflow in plain words ----------

export type Explained =
  | { kind: 'transform'; name?: string; type?: string; steps: string[]; notes: string[] }
  | { kind: 'workflow'; name?: string; nodes: FlowNode[]; notes: string[] };

export function explain(text: string): Explained {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    throw new Error(`This is not valid JSON: ${(e as Error).message}`);
  }
  const d = obj(doc);
  const def = obj(d['definition']);
  if (def['steps'] || d['steps']) {
    const definition = def['steps'] ? def : d;
    const nodes = workflowNodes(d['trigger'] ?? {}, definition);
    const notes: string[] = [];
    const steps = obj(definition['steps']);
    const start = str(definition['start']);
    if (!start) notes.push('The definition has no "start", so ISC does not know which step runs first.');
    else if (!(start in steps)) notes.push(`"start" names the step "${start}", which is not in "steps".`);
    for (const [id, s] of Object.entries(steps)) {
      const next = [str(obj(s)['nextStep']), str(obj(s)['defaultStep']), ...arr(obj(s)['choices']).map((c) => str(obj(c)['nextStep']))].filter((x): x is string => !!x);
      for (const n of next) if (!(n in steps)) notes.push(`Step "${id}" goes to "${n}", which does not exist.`);
    }
    if (!Object.values(steps).some((s) => /^(success|failure)$/i.test(String(obj(s)['type'] ?? '')))) notes.push('No step ends the workflow (type "success" or "failure").');
    if (!d['trigger']) notes.push('No trigger is included, so this shows the steps only.');
    return { kind: 'workflow', name: str(d['name']), nodes, notes };
  }
  if (d['type'] && (d['attributes'] !== undefined || typeof d['type'] === 'string')) {
    const notes: string[] = [];
    if (!d['name']) notes.push('A transform saved in ISC needs a "name"; a transform nested inside another does not.');
    return { kind: 'transform', name: str(d['name']), type: str(d['type']), steps: transformInWords(d), notes };
  }
  throw new Error('This does not look like a transform (it needs "type") or a workflow (it needs "definition" with "steps").');
}

// ---------- Rule starters ----------

export interface RuleStarter {
  type: string;
  name: string;
  runs: 'cloud' | 'connector';
  usedBy: string;
  purpose: string;
  inputs: [name: string, type: string, purpose: string][];
  returns: string;
  code: string;
}

const head = (r: Pick<RuleStarter, 'name' | 'type' | 'purpose'>) => `// ${r.name} (${r.type})\n// ${r.purpose}\n`;
const mk = (r: Omit<RuleStarter, 'code'>, body: string): RuleStarter => ({ ...r, code: `${head(r)}${r.inputs.map(([n, t, p]) => `//   ${n} (${t}): ${p}`).join('\n')}\n// Returns: ${r.returns}\n\n${body}\n` });

export const RULE_STARTERS: RuleStarter[] = [
  mk(
    { type: 'IdentityAttribute', name: 'Identity Attribute Rule', runs: 'cloud', usedBy: 'An identity profile mapping', purpose: 'Calculates the value of one identity attribute.', inputs: [['log', 'org.apache.log4j.Logger', 'Logger; only SailPoint sees cloud rule logs'], ['idn', 'sailpoint.server.IdnRuleUtil', 'Read-only helpers to look things up in ISC'], ['identity', 'sailpoint.object.Identity', 'The identity being calculated'], ['oldValue', 'Object', 'The value the attribute had before'], ['attributeDefinition', 'sailpoint.object.ObjectAttribute', 'The attribute being calculated']], returns: 'the new value (usually a String), or null for none' },
    `import sailpoint.object.Identity;\n\nString first = identity.getFirstname();\nString last = identity.getLastname();\nif (first == null || last == null) {\n  return null;\n}\nreturn (first + "." + last).toLowerCase();`,
  ),
  mk(
    { type: 'AttributeGenerator', name: 'Account Profile Attribute Generator', runs: 'cloud', usedBy: 'A field of an account create policy', purpose: 'Generates the value of an account attribute when an account is created, for example a unique user name.', inputs: [['log', 'org.apache.log4j.Logger', 'Logger'], ['idn', 'sailpoint.server.IdnRuleUtil', 'Read-only helpers, including uniqueness checks against what ISC has aggregated'], ['identity', 'sailpoint.object.Identity', 'The identity the account is for'], ['application', 'sailpoint.object.Application', 'The source'], ['field', 'sailpoint.object.Field', 'The create-policy field being filled']], returns: 'String: the value for the field' },
    `import sailpoint.object.Identity;\nimport org.apache.commons.lang.StringUtils;\n\nint MAX_TRIES = 20;\nString first = StringUtils.trimToEmpty(identity.getFirstname()).toLowerCase();\nString last = StringUtils.trimToEmpty(identity.getLastname()).toLowerCase();\nif (first.isEmpty() || last.isEmpty()) {\n  return null;\n}\nString base = first.substring(0, 1) + last;\nfor (int i = 0; i < MAX_TRIES; i++) {\n  String candidate = i == 0 ? base : base + i;\n  // Uniqueness is checked against accounts ISC has already aggregated, not the live system.\n  if (idn.isUniqueLDAPValue(identity.getName(), application.getName(), "sAMAccountName", candidate)) {\n    return candidate;\n  }\n}\nreturn null;`,
  ),
  mk(
    { type: 'AttributeGeneratorFromTemplate', name: 'Account Profile Attribute Generator (from Template)', runs: 'cloud', usedBy: 'A field of an account create policy that has a template', purpose: 'Like the attribute generator, but starts from the template text set on the field.', inputs: [['log', 'org.apache.log4j.Logger', 'Logger'], ['idn', 'sailpoint.server.IdnRuleUtil', 'Read-only helpers'], ['identity', 'sailpoint.object.Identity', 'The identity the account is for'], ['application', 'sailpoint.object.Application', 'The source'], ['field', 'sailpoint.object.Field', 'The create-policy field; its template is in its attributes']], returns: 'String: the value for the field' },
    `import sailpoint.object.Field;\n\nString template = (String) field.getAttribute("template");\nif (template == null) {\n  return null;\n}\n// Replace the placeholders of your template here.\nreturn template.replace("$(firstname)", identity.getFirstname()).replace("$(lastname)", identity.getLastname());`,
  ),
  mk(
    { type: 'BeforeProvisioning', name: 'Before Provisioning Rule', runs: 'cloud', usedBy: 'A source, before ISC sends a change to it', purpose: 'Changes the provisioning plan on its way out, for example turns a disable into a move to another container. Not for creating new attributes: use the create policy for that.', inputs: [['log', 'org.apache.log4j.Logger', 'Logger'], ['idn', 'sailpoint.server.IdnRuleUtil', 'Read-only helpers'], ['plan', 'sailpoint.object.ProvisioningPlan', 'The instructions about to be sent to the source'], ['application', 'sailpoint.object.Application', 'The source and its settings']], returns: 'nothing; the rule changes "plan" in place' },
    `import sailpoint.object.ProvisioningPlan;\nimport sailpoint.object.ProvisioningPlan.AccountRequest;\nimport sailpoint.object.ProvisioningPlan.AttributeRequest;\n\nfor (AccountRequest request : plan.getAccountRequests()) {\n  if (AccountRequest.Operation.Disable.equals(request.getOperation())) {\n    // Example: also set a description when an account is disabled.\n    request.add(new AttributeRequest("description", ProvisioningPlan.Operation.Set, "Disabled by ISC"));\n  }\n}`,
  ),
  mk(
    { type: 'Correlation', name: 'Correlation Rule', runs: 'cloud', usedBy: 'A source, when an account is matched to an identity', purpose: 'Finds the identity an account belongs to when a simple attribute match is not enough.', inputs: [['log', 'org.apache.log4j.Logger', 'Logger'], ['idn', 'sailpoint.server.IdnRuleUtil', 'Read-only helpers'], ['account', 'sailpoint.object.ResourceObject', 'The account being matched'], ['application', 'sailpoint.object.Application', 'The source']], returns: 'Map with "identityAttributeName" and "identityAttributeValue", or an empty Map for no match' },
    `import java.util.HashMap;\nimport java.util.Map;\n\nMap result = new HashMap();\nString employeeId = account.getStringAttribute("employeeNumber");\nif (employeeId != null && !employeeId.isEmpty()) {\n  result.put("identityAttributeName", "employeeNumber");\n  result.put("identityAttributeValue", employeeId.trim());\n}\nreturn result;`,
  ),
  mk(
    { type: 'ManagerCorrelation', name: 'Manager Correlation Rule', runs: 'cloud', usedBy: 'An authoritative source, to find each identity\'s manager', purpose: 'Finds the manager when the value in the source needs work before it can be matched.', inputs: [['log', 'org.apache.log4j.Logger', 'Logger'], ['idn', 'sailpoint.server.IdnRuleUtil', 'Read-only helpers'], ['link', 'sailpoint.object.Link', 'The account of the identity whose manager is wanted'], ['managerAttributeValue', 'String', 'The manager value read from the source'], ['application', 'sailpoint.object.Application', 'The source']], returns: 'Map with "identityAttributeName" and "identityAttributeValue" that identify the manager' },
    `import java.util.HashMap;\nimport java.util.Map;\n\nMap result = new HashMap();\nif (managerAttributeValue != null && !managerAttributeValue.isEmpty()) {\n  result.put("identityAttributeName", "employeeNumber");\n  result.put("identityAttributeValue", managerAttributeValue.trim());\n}\nreturn result;`,
  ),
  mk(
    { type: 'Transform', name: 'Generic Rule (called from a transform)', runs: 'cloud', usedBy: 'A transform of type "rule"', purpose: 'Logic that transforms cannot express, called from a transform with named values.', inputs: [['log', 'org.apache.log4j.Logger', 'Logger'], ['idn', 'sailpoint.server.IdnRuleUtil', 'Read-only helpers'], ['identity', 'sailpoint.object.Identity', 'The identity, when the transform runs for one'], ['(your names)', 'Object', 'Every extra attribute of the calling transform arrives as a variable of that name']], returns: 'the value for the transform' },
    `// The calling transform: { "type": "rule", "attributes": { "name": "This rule's name", "myInput": { ...another transform... } } }\nif (myInput == null) {\n  return null;\n}\nreturn myInput.toString().trim();`,
  ),
  mk(
    { type: 'BuildMap', name: 'BuildMap Rule (delimited file)', runs: 'connector', usedBy: 'A delimited file source, for each line read', purpose: 'Changes the values of a line of the file before ISC turns it into an account.', inputs: [['col', 'java.util.List', 'The column names'], ['record', 'java.util.List', 'The values of this line'], ['application', 'sailpoint.object.Application', 'The source'], ['schema', 'sailpoint.object.Schema', 'The account or group schema']], returns: 'Map of attribute name to value' },
    `import sailpoint.connector.DelimitedFileConnector;\nimport java.util.Map;\n\nMap map = DelimitedFileConnector.defaultBuildMap(col, record);\nString status = (String) map.get("status");\nif (status != null) {\n  map.put("status", status.trim().toUpperCase());\n}\nreturn map;`,
  ),
  mk(
    { type: 'WebServiceBeforeOperationRule', name: 'Web Services Before Operation Rule', runs: 'connector', usedBy: 'A Web Services source, before an HTTP operation', purpose: 'Changes the request before it is sent, for example adds a header or a token, or prepares the next page.', inputs: [['application', 'sailpoint.object.Application', 'The source and its settings'], ['requestEndPoint', 'sailpoint.connector.webservices.EndPoint', 'The request about to be sent: address, headers, body'], ['oldResponseMap', 'java.util.Map', 'The response of the earlier call of the same operation, if any'], ['restClient', 'sailpoint.connector.webservices.WebServicesClient', 'A client to make extra calls'], ['provisioningPlan', 'sailpoint.object.ProvisioningPlan', 'The plan, for provisioning operations']], returns: 'the EndPoint (requestEndPoint), or a Map that may hold "updatedEndPoint" and "connectorStateMap"' },
    `import java.util.Map;\nimport sailpoint.connector.webservices.EndPoint;\n\nMap header = requestEndPoint.getHeader();\nheader.put("X-Request-Source", "ISC");\nrequestEndPoint.setHeader(header);\n// Never log a token or password. Mark sensitive values so they are masked:\n// connector.common.logging.LogContext.addSensitiveValue(secret);\nreturn requestEndPoint;`,
  ),
  mk(
    { type: 'WebServiceAfterOperationRule', name: 'Web Services After Operation Rule', runs: 'connector', usedBy: 'A Web Services source, after an HTTP operation', purpose: 'Reshapes the response when the response mapping cannot read it as it is.', inputs: [['application', 'sailpoint.object.Application', 'The source and its settings'], ['requestEndPoint', 'sailpoint.connector.webservices.EndPoint', 'The request that was sent'], ['processedResponseObject', 'java.util.List', 'The accounts or groups the connector read with the response mapping'], ['rawResponseObject', 'String', 'The response as text (JSON or XML)'], ['restClient', 'sailpoint.connector.webservices.WebServicesClient', 'A client to make extra calls']], returns: 'Map; it may hold "data" (the list of objects) and "connectorStateMap" (values to keep on the source)' },
    `import java.util.HashMap;\nimport java.util.List;\nimport java.util.Map;\n\nMap result = new HashMap();\nif (processedResponseObject != null) {\n  for (Map item : processedResponseObject) {\n    Object status = item.get("status");\n    item.put("disabled", !"ACTIVE".equals(status));\n  }\n  result.put("data", processedResponseObject);\n}\nreturn result;`,
  ),
  mk(
    { type: 'JDBCBuildMap', name: 'JDBC BuildMap Rule', runs: 'connector', usedBy: 'A JDBC source, for each row read', purpose: 'Changes the values of a database row before ISC turns it into an account.', inputs: [['application', 'sailpoint.object.Application', 'The source'], ['state', 'java.util.Map', 'Values kept between rows of one aggregation'], ['result', 'java.sql.ResultSet', 'The current row'], ['connection', 'java.sql.Connection', 'The database connection'], ['schema', 'sailpoint.object.Schema', 'The account or group schema']], returns: 'Map of attribute name to value' },
    `import sailpoint.connector.JDBCConnector;\nimport java.util.Map;\n\nMap map = JDBCConnector.buildMapFromResultSet(result, schema);\nObject active = map.get("ACTIVE");\nmap.put("disabled", !"Y".equals(active));\nreturn map;`,
  ),
  mk(
    { type: 'JDBCProvision', name: 'JDBC Provision Rule', runs: 'connector', usedBy: 'A JDBC source, to create, change or disable accounts', purpose: 'Runs the SQL that carries out a provisioning plan.', inputs: [['application', 'sailpoint.object.Application', 'The source'], ['schema', 'sailpoint.object.Schema', 'The account schema'], ['connection', 'java.sql.Connection', 'The database connection'], ['plan', 'sailpoint.object.ProvisioningPlan', 'What has to be done']], returns: 'sailpoint.object.ProvisioningResult' },
    `import java.sql.PreparedStatement;\nimport sailpoint.object.ProvisioningPlan.AccountRequest;\nimport sailpoint.object.ProvisioningResult;\n\nProvisioningResult result = new ProvisioningResult();\ntry {\n  for (AccountRequest request : plan.getAccountRequests()) {\n    if (AccountRequest.Operation.Disable.equals(request.getOperation())) {\n      // Always use a prepared statement; never build SQL by joining text.\n      PreparedStatement st = connection.prepareStatement("UPDATE users SET active = 'N' WHERE login = ?");\n      st.setString(1, request.getNativeIdentity());\n      st.executeUpdate();\n      st.close();\n    }\n  }\n  result.setStatus(ProvisioningResult.STATUS_COMMITTED);\n} catch (Exception e) {\n  result.setStatus(ProvisioningResult.STATUS_FAILED);\n  result.addError(e);\n}\nreturn result;`,
  ),
  mk(
    { type: 'SAPBuildMap', name: 'SAP BuildMap Rule', runs: 'connector', usedBy: 'An SAP source, for each account read', purpose: 'Adds or changes attributes of an SAP account while it is read.', inputs: [['object', 'sailpoint.object.Attributes', 'The account as read so far'], ['connector', 'sailpoint.connector.SAPInternalConnector', 'The connector'], ['state', 'java.util.Map', 'Values kept between accounts'], ['application', 'sailpoint.object.Application', 'The source'], ['schema', 'sailpoint.object.Schema', 'The account schema'], ['destination', 'com.sap.conn.jco.JCoDestination', 'The SAP connection']], returns: 'nothing; the rule changes "object" in place' },
    `// Example: add a fixed attribute. Read more values through "destination" when needed.\nobject.put("source", "SAP");`,
  ),
  ...(['BeforeCreate', 'AfterCreate', 'BeforeModify', 'AfterModify', 'BeforeDelete', 'AfterDelete'] as const).map((w) =>
    mk(
      { type: `Connector${w}`, name: `${w.replace(/([a-z])([A-Z])/, '$1 $2')} Rule (PowerShell, IQService)`, runs: 'connector', usedBy: 'An Active Directory or other IQService source', purpose: `Runs a PowerShell script on the IQService host ${w.startsWith('Before') ? 'before' : 'after'} an account is ${w.replace(/^(Before|After)/, '').toLowerCase().replace('modify', 'changed').replace('create', 'created').replace('delete', 'deleted')}.`, inputs: [['$env:Request', 'file path', 'A file with the account request (XML)'], ['$env:Result', 'file path', 'A file with the result so far (after-rules)'], ['$env:Application', 'file path', 'A file with the source settings']], returns: 'nothing; write errors to the result so ISC shows them' },
      `# PowerShell. Keep the script on the IQService host short; put the logic in a script file there.\nAdd-Type -Path "C:\\SailPoint\\IQService\\Utils.dll"\n$sReader = New-Object System.IO.StringReader([System.String]$env:Request)\n$xmlReader = [System.Xml.XmlTextReader]([sailpoint.utils.xml.XmlUtil]::getReader($sReader))\n$requestObject = New-Object Sailpoint.Utils.objects.AccountRequest($xmlReader)\n\n$nativeIdentity = $requestObject.NativeIdentity\n# Call your own script with what it needs. Never write passwords to a log.\n# & "C:\\SailPoint\\Scripts\\${w}.ps1" -NativeIdentity $nativeIdentity`,
    ),
  ),
];

// ---------- Rule checker ----------

export interface RuleFinding {
  level: 'Fix' | 'Look';
  line: number | null;
  text: string;
}

export function checkRule(code: string, type?: string): RuleFinding[] {
  const starter = RULE_STARTERS.find((r) => r.type === type);
  const out: RuleFinding[] = [];
  const lines = code.split(/\r?\n/);
  const strip = (l: string) => l.replace(/\/\/.*$/, '');
  const each = (re: RegExp, level: RuleFinding['level'], text: string) => lines.forEach((l, i) => re.test(strip(l)) && out.push({ level, line: i + 1, text }));
  const powershell = !!type?.startsWith('Connector') && /Before|After/.test(type);
  if (!code.trim()) return [{ level: 'Fix', line: null, text: 'There is no code to check.' }];
  if (!powershell) {
    each(/System\.(out|err)\.print|\.printStackTrace\s*\(/, 'Fix', 'Writes to the console. Use the logger ("log") so the message goes where rule logs go.');
    each(/catch\s*\([^)]*\)\s*\{\s*\}/, 'Fix', 'An empty catch hides the error. Log it or let it stop the rule.');
    each(/while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\)/, 'Look', 'A loop with no end condition. Make sure it always stops; a rule that runs too long is cut off.');
    each(/Thread\.sleep|new\s+Thread\b/, 'Fix', 'Threads and sleeping are not allowed in rules.');
    each(/Runtime\.getRuntime|ProcessBuilder|System\.exit|Class\.forName|\.getDeclared(Method|Field)/, 'Fix', 'Starts a program, exits or uses reflection. SailPoint rejects these in rules.');
  }
  each(/\b(password|passwd|secret|token|apikey|api_key|authorization)\b[^;\n]{0,40}(log\.|Write-Host|Write-Output|Out-File)|(log\.(debug|info|warn|error|trace)|Write-Host|Write-Output)\s*\(?[^;\n]*(password|passwd|secret|token|apikey|api_key|authorization)/i, 'Fix', 'This may write a password, secret or token to a log. Do not log sensitive values.');
  each(/(password|passwd|secret|apikey|api_key|client_secret)\s*=\s*["'][^"'$]{4,}["']|Bearer\s+[A-Za-z0-9._-]{16,}/i, 'Fix', 'A secret looks hard-coded. Keep secrets in the source settings, not in rule code.');
  if (starter?.runs === 'cloud') {
    each(/java\.net\.|HttpClient|HttpURLConnection|new\s+URL\s*\(|java\.io\.File\b|new\s+File\s*\(|FileWriter|FileReader|java\.sql\./, 'Fix', 'A cloud rule cannot reach files, databases or the network. Only connector rules, which run on the Virtual Appliance, can.');
    if (type === 'IdentityAttribute') each(/idn\.(isUnique|countIdentit|findIdentit|getAccountBy|attrSearchCount)/, 'Look', 'An identity attribute rule runs for every identity on every refresh. SailPoint advises against uniqueness checks and searches here; generate unique values in an attribute generator rule.');
    out.push({ level: 'Look', line: null, text: 'A cloud rule is reviewed by SailPoint before it runs in a tenant. Its logs are visible to SailPoint only.' });
  }
  if (starter?.runs === 'connector' && !powershell) each(/\bidn\s*\./, 'Fix', 'A connector rule runs on the Virtual Appliance and has no "idn" helper: it cannot look things up in ISC.');
  if (type === 'JDBCProvision' || type === 'JDBCBuildMap') each(/(executeQuery|executeUpdate|prepareStatement|createStatement\(\)\.execute\w*)\s*\(\s*"[^"]*"\s*\+/, 'Fix', 'SQL built by joining text can be attacked through a value. Use a prepared statement with "?" placeholders.');
  if (starter && !powershell && !/nothing/.test(starter.returns) && !/\breturn\b/.test(lines.map(strip).join('\n'))) out.push({ level: 'Fix', line: null, text: `This rule type must return ${starter.returns}, and the code has no "return".` });
  if (starter && !powershell) {
    const known = starter.inputs.map((i) => i[0]).filter((n) => /^[A-Za-z_]\w*$/.test(n));
    const unused = known.filter((n) => !new RegExp(`\\b${n}\\b`).test(lines.map(strip).join('\n')) && !['log', 'idn', 'restClient', 'application', 'schema', 'state', 'connection', 'oldValue', 'attributeDefinition', 'field', 'col', 'oldResponseMap', 'provisioningPlan', 'connector', 'destination'].includes(n));
    if (unused.length) out.push({ level: 'Look', line: null, text: `The rule does not use ${unused.join(', ')}, which ${unused.length === 1 ? 'is' : 'are'} normally what this rule type works on.` });
  }
  if (lines.length > 400) out.push({ level: 'Look', line: null, text: `${lines.length} lines is long for a rule. Long rules are hard to review and slow to run.` });
  if (!out.some((f) => f.level === 'Fix')) out.push({ level: 'Look', line: null, text: 'No common mistake was found. This check reads the text only; it does not compile or run the rule.' });
  return out;
}

// ---------- Workflow library: every trigger, action and operator this tenant offers ----------

export interface LibraryItem {
  id: string;
  name: string;
  description: string;
  kind: 'trigger' | 'action' | 'operator';
  fields: { name: string; label: string; required: boolean; type: string }[];
  example?: unknown;
}

export async function workflowLibrary(t: Transport): Promise<{ items: LibraryItem[]; notes: string[] }> {
  const items: LibraryItem[] = [];
  const notes: string[] = [];
  for (const [path, kind] of [['/workflow-library/v1/triggers', 'trigger'], ['/workflow-library/v1/actions', 'action'], ['/workflow-library/v1/operators', 'operator']] as const) {
    try {
      for await (const x of pageList(t, path, {}, { max: 2000 })) {
        items.push({
          id: String(x['id'] ?? ''),
          name: str(x['name']) ?? String(x['id'] ?? ''),
          description: str(x['description']) ?? '',
          kind,
          fields: arr(x['formFields']).map(obj).map((f) => ({ name: String(f['name'] ?? ''), label: str(f['helpText']) ?? str(f['label']) ?? '', required: f['required'] === true, type: String(f['type'] ?? 'text') })).filter((f) => f.name),
          example: x['inputExample'] ?? x['exampleOutput'] ?? undefined,
        });
      }
    } catch (e) {
      notes.push(`The ${kind}s could not be read (${reason(e)}).`);
    }
  }
  items.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  return { items, notes };
}

// ---------- Connector setup review for one source ----------

export interface SourceReview {
  source: { id: string; name: string; connector: string; authoritative: boolean; owner?: string; cluster?: string };
  facts: [string, string][];
  findings: { level: 'Fix' | 'Look' | 'OK'; text: string }[];
  /** For a Web Services source: its operations, with nothing secret. */
  operations: { name: string; type: string; method: string; url: string; rootPath: string; paging: boolean; beforeRule: string; afterRule: string; mapped: number }[];
  schemas: { name: string; attributes: number; names: string[]; identity?: string; display?: string; entitlements: string[] }[];
  notes: string[];
}

export async function reviewSource(t: Transport, id: string, onProgress?: (m: string) => void): Promise<SourceReview> {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new Error('Pick a source.');
  const notes: string[] = [];
  onProgress?.('Reading the source...');
  const s = obj((await t.request({ method: 'GET', path: `/sources/v1/${id}` })).data);
  const findings: SourceReview['findings'] = [];
  const add = (level: 'Fix' | 'Look' | 'OK', text: string) => findings.push({ level, text });
  const attrs = obj(s['connectorAttributes']);
  const features = arr(s['features']).map(String);
  const isAuth = s['authoritative'] === true;

  const schemas: SourceReview['schemas'] = [];
  onProgress?.('Reading the schemas...');
  try {
    for await (const sc of pageList(t, `/sources/v1/${id}/schemas`, {}, { max: 50 })) {
      const as = arr(sc['attributes']).map(obj);
      schemas.push({ name: String(sc['name'] ?? '?'), attributes: as.length, names: as.map((a) => String(a['name'])), identity: str(sc['identityAttribute']), display: str(sc['displayAttribute']), entitlements: as.filter((a) => a['isEntitlement'] === true).map((a) => String(a['name'])) });
    }
  } catch (e) {
    notes.push(`The schemas could not be read (${reason(e)}). This needs the scope idn:source-schema:read.`);
  }
  let policies: Record<string, unknown>[] = [];
  onProgress?.('Reading the create policy...');
  try {
    for await (const p of pageList(t, `/sources/v1/${id}/provisioning-policies`, {}, { max: 20 })) policies.push(p);
  } catch (e) {
    notes.push(`The provisioning policies could not be read (${reason(e)}).`);
    policies = [];
  }
  let matching: Record<string, unknown>[] | null = null;
  try {
    matching = arr(obj((await t.request({ method: 'GET', path: `/sources/v1/${id}/correlation-config` })).data)['attributeAssignments']).map(obj);
  } catch (e) {
    if ((e as { status?: number }).status === 404) matching = [];
    else notes.push(`The matching rules could not be read (${reason(e)}).`);
  }

  // What every source should have.
  if (!str(obj(s['owner'])['id'])) add('Fix', 'The source has no owner. Approvals and reviews that go to the source owner have nobody to go to.');
  else add('OK', `Owner: ${str(obj(s['owner'])['name']) ?? 'set'}.`);
  if (s['healthy'] === false) add('Fix', `ISC reports a connection problem${str(s['status']) ? ` (${str(s['status'])})` : ''}. Test the connection in ISC.`);
  else add('OK', 'ISC reports no connection problem.');
  const account = schemas.find((x) => x.name.toLowerCase() === 'account');
  if (schemas.length) {
    if (!account) add('Fix', 'There is no account schema.');
    else {
      if (!account.identity) add('Fix', 'The account schema has no account ID attribute. ISC cannot tell accounts apart without it.');
      if (!account.display) add('Look', 'The account schema has no account name attribute, so accounts show their ID.');
      if (!account.attributes) add('Fix', 'The account schema has no attributes.');
      if (!isAuth && !account.entitlements.length) add('Look', 'No account attribute is marked as an entitlement, so ISC sees accounts but no access on this source.');
      else if (account.entitlements.length) add('OK', `Entitlement attributes: ${account.entitlements.join(', ')}.`);
    }
  }
  if (matching) {
    if (isAuth) add('OK', 'Authoritative source: identities are created from its accounts, so no matching rule is needed.');
    else if (!matching.length && !str(obj(s['accountCorrelationRule'])['name'])) add('Fix', 'No matching rule is set, so every account stays unlinked until someone links it by hand.');
    else add('OK', matching.length ? `Accounts are matched by ${matching.map((m) => `account ${String(m['value'])} = identity ${String(m['property']).replace(/^attribute\./, '')}`).join(', then ')}.` : `Accounts are matched by the rule ${str(obj(s['accountCorrelationRule'])['name'])}.`);
    if (account && matching.length) for (const m of matching) if (!account.names.includes(String(m['value']))) add('Fix', `The matching rule uses the account attribute "${String(m['value'])}", which is not in the account schema, so it can never match.`);
  }
  const create = policies.find((p) => String(p['usageType']).toUpperCase() === 'CREATE');
  // A source that lists no features at all tells us nothing; only a list without provisioning does.
  const canProvision = features.length ? features.some((f) => /PROVISIONING/i.test(f)) : !!create;
  if (!isAuth) {
    if (!canProvision && features.length) add('Look', 'The connector does not list provisioning among its features, so ISC reads this source but cannot change accounts on it.');
    else if (!create || !arr(create['fields']).length) add('Fix', 'The source can create accounts but has no create policy, so a new account would be created with no attributes set.');
    else {
      const fields = arr(create['fields']).map(obj);
      const empty = fields.filter((f) => !str(obj(f['transform'])['type']));
      add('OK', `The create policy fills ${fields.length} field${fields.length === 1 ? '' : 's'}.`);
      if (empty.length) add('Look', `${empty.length} create-policy field${empty.length === 1 ? ' has' : 's have'} no value set: ${empty.slice(0, 8).map((f) => String(f['name'])).join(', ')}. A required one stops account creation.`);
    }
    if (canProvision && features.length && !features.some((f) => /ENABLE/i.test(f))) add('Look', 'The connector does not list enable/disable among its features. A lifecycle state that disables accounts will not work on this source.');
  }
  if (str(obj(s['beforeProvisioningRule'])['name'])) add('Look', `A before-provisioning rule changes every request to this source: ${str(obj(s['beforeProvisioningRule'])['name'])}.`);
  if (!s['cluster'] && /\bVA\b|virtual|direct/i.test(`${str(s['connectorName']) ?? ''} ${str(s['type']) ?? ''}`) === false && attrs['cloudExternalId'] === undefined) notes.push('This source has no Virtual Appliance cluster; that is normal for a SaaS connector or a file source.');

  // Web Services: one line per operation, with nothing secret.
  const operations: SourceReview['operations'] = [];
  const ops = arr(attrs['connectionParameters']).map(obj);
  for (const o of ops) {
    operations.push({
      name: str(o['uniqueNameForEndPoint']) ?? str(o['operationType']) ?? '?',
      type: str(o['operationType']) ?? '?',
      method: str(o['httpMethodType']) ?? '?',
      url: (str(o['contextUrl']) ?? str(o['fullUrl']) ?? '').replace(/([?&](?:key|token|secret|password|apikey|api_key|access_token)=)[^&]+/gi, '$1(hidden)'),
      rootPath: str(o['rootPath']) ?? '',
      paging: !!str(o['paginationSteps']) || !!str(o['pagingInitialOffset']),
      beforeRule: str(o['beforeRule']) ?? '',
      afterRule: str(o['afterRule']) ?? '',
      mapped: Object.keys(obj(o['resMappingObj'])).length,
    });
  }
  if (ops.length) {
    const types = operations.map((o) => o.type);
    if (!types.includes('Test Connection')) add('Fix', 'There is no Test Connection operation, so the source cannot be tested or saved as healthy.');
    for (const need of ['Account Aggregation']) if (!types.includes(need)) add('Fix', `There is no ${need} operation, so ISC cannot read accounts.`);
    for (const o of operations.filter((x) => /Aggregation/.test(x.type))) {
      if (!o.rootPath) add('Look', `"${o.name}" has no root path. If the accounts sit in a list inside the response, the root path must point to that list.`);
      if (!o.mapped) add('Fix', `"${o.name}" has no response mapping, so nothing is read from the response.`);
      if (!o.paging) add('Look', `"${o.name}" has no paging. If the API returns results in pages, only the first page is read.`);
    }
    if (canProvision && !types.some((x) => /Create Account/.test(x))) add('Look', 'There is no Create Account operation.');
    if (!types.some((x) => /Disable Account/.test(x))) add('Look', 'There is no Disable Account operation, so leavers cannot be disabled on this source.');
    if (!types.some((x) => /Get Object/.test(x))) add('Look', 'There is no Get Object operation. ISC then cannot refresh one account after a change and waits for the next aggregation.');
  }

  const facts: [string, string][] = [
    ['Connector', `${str(s['type']) ?? '—'}${str(s['connectorName']) && s['connectorName'] !== s['type'] ? ` (${String(s['connectorName'])})` : ''}`],
    ['Role', isAuth ? 'Authoritative: identities come from it' : 'Managed: ISC reads its accounts and may change them'],
    ['Virtual Appliance cluster', str(obj(s['cluster'])['name']) ?? 'none'],
    ['What the connector can do', features.length ? features.map((f) => f.toLowerCase().replace(/_/g, ' ')).join(', ') : 'not listed'],
    ['Schemas', schemas.length ? schemas.map((x) => `${x.name} (${x.attributes} attributes)`).join(', ') : 'not read'],
    ['Create policy', create ? `${arr(create['fields']).length} fields` : 'none'],
    ['Other policies', policies.filter((p) => p !== create).map((p) => String(p['usageType']).toLowerCase()).join(', ') || 'none'],
  ];
  const order = { Fix: 0, Look: 1, OK: 2 } as const;
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { source: { id, name: String(s['name']), connector: str(s['type']) ?? '—', authoritative: isAuth, owner: str(obj(s['owner'])['name']), cluster: str(obj(s['cluster'])['name']) }, facts, findings, operations, schemas, notes };
}
/** How many documents a search query matches, with the first few names. */
export async function trySearch(t: Transport, index: string, query: string): Promise<{ count: number | null; first: string[] }> {
  const indices = ['identities', 'accounts', 'roles', 'accessprofiles', 'entitlements', 'events', 'accountactivities'];
  if (!indices.includes(index)) throw new Error('Pick what to search.');
  if (!query.trim()) throw new Error('Type a query.');
  const r = await t.request({ method: 'POST', path: '/search/v1', query: { limit: 5, count: true }, body: { indices: [index], query: { query }, includeNested: false } });
  const n = Number(r.headers['x-total-count']);
  return { count: r.headers['x-total-count'] !== undefined && Number.isFinite(n) ? n : null, first: arr(r.data).map((d) => str(obj(d)['displayName']) ?? str(obj(d)['name']) ?? String(obj(d)['id'] ?? '?')) };
}
