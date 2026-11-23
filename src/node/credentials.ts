import { HttpTransport } from '../core/http-transport.js';

export interface Credentials {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

/**
 * Reads credentials from the environment. The SailPoint CLI and SDK variable
 * names (SAIL_BASE_URL, SAIL_CLIENT_ID, SAIL_CLIENT_SECRET) work too, so an
 * existing setup can be reused.
 */
export function credentialsFromEnv(env: NodeJS.ProcessEnv = process.env, overrideBase?: string): Credentials {
  const baseUrl = overrideBase ?? env['ISC_BASE_URL'] ?? env['ISC_TENANT'] ?? env['SAIL_BASE_URL'];
  const clientId = env['ISC_CLIENT_ID'] ?? env['SAIL_CLIENT_ID'];
  const clientSecret = env['ISC_CLIENT_SECRET'] ?? env['SAIL_CLIENT_SECRET'];
  const missing = [
    !baseUrl && 'ISC_BASE_URL (or ISC_TENANT)',
    !clientId && 'ISC_CLIENT_ID',
    !clientSecret && 'ISC_CLIENT_SECRET',
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(', ')}. Create a personal access token for a read-only reporting identity and set these environment variables.`,
    );
  }
  return { baseUrl: baseUrl!, clientId: clientId!, clientSecret: clientSecret! };
}

export function transportFor(c: Credentials, onWait?: (ms: number, reason: string) => void): HttpTransport {
  return new HttpTransport({ ...c, onWait });
}
