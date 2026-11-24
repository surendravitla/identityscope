/**
 * Set at build time when identityscope is packaged as a single executable
 * (IdentityScope.exe). Absent when installed with npm.
 */
declare const ISC_REPORTS_EXE_VERSION: string | undefined;

export const EXE_VERSION: string | undefined = typeof ISC_REPORTS_EXE_VERSION !== 'undefined' ? ISC_REPORTS_EXE_VERSION : undefined;

/** True inside IdentityScope.exe: the program is process.execPath itself, with no separate script. */
export const IS_EXE = EXE_VERSION !== undefined;
