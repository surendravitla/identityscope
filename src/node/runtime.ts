/**
 * Set at build time when identityscope is packaged:
 * - ISC_REPORTS_EXE_VERSION: as a single executable (IdentityScope.exe);
 * - ISC_REPORTS_BUNDLE_VERSION: as one script for an installed Node.js (the Node.js edition).
 * Both are absent when installed with npm.
 */
declare const ISC_REPORTS_EXE_VERSION: string | undefined;
declare const ISC_REPORTS_BUNDLE_VERSION: string | undefined;

export const EXE_VERSION: string | undefined = typeof ISC_REPORTS_EXE_VERSION !== 'undefined' ? ISC_REPORTS_EXE_VERSION : undefined;
export const BUNDLE_VERSION: string | undefined = typeof ISC_REPORTS_BUNDLE_VERSION !== 'undefined' ? ISC_REPORTS_BUNDLE_VERSION : undefined;

/** True inside IdentityScope.exe: the program is process.execPath itself, with no separate script. */
export const IS_EXE = EXE_VERSION !== undefined;
/** True in the Node.js edition: one script (identityscope.cjs) run by an installed Node.js. */
export const IS_NODE_BUNDLE = BUNDLE_VERSION !== undefined;
