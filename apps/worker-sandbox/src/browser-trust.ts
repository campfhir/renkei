/**
 * The certificate authorities this machine was given beyond the public
 * ones, handed on to the sandbox's Chromium.
 *
 * Where a sandbox's traffic leaves through a proxy that re-signs https
 * (Azure's sandbox egress proxy, a company's inspecting firewall), the
 * platform or the operator adds the proxy's authority to the system
 * bundle, and git, curl, Node and Python go on working. Chromium does
 * not read that bundle: it trusts its own list of public roots and, on
 * Linux, what is in the NSS database under its HOME. Without this every
 * https page ends in ERR_CERT_AUTHORITY_INVALID.
 *
 * So the worker finds the authorities that were ADDED here — in the
 * system bundle and not among the ones the distribution ships — and
 * writes them into an NSS database once (`certutil`, from libnss3-tools
 * in the image). The launcher copies it under each browser's HOME
 * (docker/sandbox-browser-launcher.sh). Only those authorities are
 * added; certificate validation itself stays on, and a machine that was
 * given none gets a browser exactly as before.
 *
 * SANDBOX_BROWSER_EXTRA_CA_CERTS names a PEM file to use instead of
 * looking (a bundle mounted for the browser alone); `none` adds nothing.
 */
import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { logger } from './logger';

const run = promisify(execFile);

const SYSTEM_BUNDLE = '/etc/ssl/certs/ca-certificates.crt';
/** What the ca-certificates package ships: the public roots, one file each. */
const DISTRIBUTION_DIR = '/usr/share/ca-certificates';

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

function pemBlocks(pem: string): string[] {
  return pem.match(PEM_BLOCK) ?? [];
}

/** A certificate's bytes as one string, whatever its line breaks. */
function body(block: string): string {
  return block.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
}

function isAuthority(block: string): boolean {
  try {
    return new X509Certificate(block).ca;
  } catch {
    return false;
  }
}

/**
 * The authorities in `bundle` that are not among `shipped`: what was
 * added to this machine. Each once, in the bundle's order; a block that
 * is not a certificate authority is left out.
 */
export function addedAuthorities(bundle: string, shipped: readonly string[]): string[] {
  const known = new Set(shipped.flatMap(pemBlocks).map(body));
  const added: string[] = [];
  for (const block of pemBlocks(bundle)) {
    const key = body(block);
    if (known.has(key)) continue;
    known.add(key);
    if (isAuthority(block)) added.push(block);
  }
  return added;
}

async function shippedAuthorities(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.crt'));
  return Promise.all(files.map((file) => readFile(path.join(file.parentPath, file.name), 'utf8')));
}

/** The authorities to hand the browser on this machine; none where it cannot tell. */
export async function extraAuthorities(env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const given = env.SANDBOX_BROWSER_EXTRA_CA_CERTS?.trim();
  if (given?.toLowerCase() === 'none') return [];
  if (given) return addedAuthorities(await readFile(given, 'utf8'), []);
  try {
    const [bundle, shipped] = await Promise.all([
      readFile(SYSTEM_BUNDLE, 'utf8'),
      shippedAuthorities(DISTRIBUTION_DIR),
    ]);
    // Nothing to compare with: every public root would count as added.
    if (shipped.length === 0) return [];
    return addedAuthorities(bundle, shipped);
  } catch {
    // Not a Debian layout (a developer's machine): nothing to hand on.
    return [];
  }
}

async function writeTrustHome(authorities: readonly string[]): Promise<string> {
  const home = await mkdtemp(path.join(tmpdir(), 'sandbox-browser-trust-'));
  const database = path.join(home, '.pki', 'nssdb');
  await mkdir(database, { recursive: true });
  await run('certutil', ['-d', `sql:${database}`, '-N', '--empty-password']);
  for (const [index, authority] of authorities.entries()) {
    const file = path.join(home, `authority-${index}.crt`);
    await writeFile(file, `${authority}\n`);
    // `C,,`: trusted to issue server certificates, and nothing else.
    await run('certutil', [
      '-d',
      `sql:${database}`,
      '-A',
      '-t',
      'C,,',
      '-n',
      `sandbox-extra-${index}`,
      '-i',
      file,
    ]);
  }
  // The launcher copies it as root; a browser started as this process's
  // own uid reads it in place.
  await chmod(home, 0o755);
  return home;
}

let trustHome: Promise<string | null> | null = null;

/**
 * A directory holding `.pki/nssdb` with this machine's added
 * authorities, made once; null where there are none to add.
 */
export function browserTrustHome(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  trustHome ??= (async () => {
    try {
      const authorities = await extraAuthorities(env);
      if (authorities.length === 0) return null;
      const home = await writeTrustHome(authorities);
      logger.info(
        'the sandbox browser trusts {count} certificate authorities this machine added to its system bundle: {subjects}',
        {
          component: 'worker-sandbox/browser-trust',
          count: authorities.length,
          subjects: authorities.map((pem) => new X509Certificate(pem).subject).join('; '),
        }
      );
      return home;
    } catch (error) {
      logger.error(
        'the certificate authorities added to this machine could not be handed to the sandbox browser; behind a proxy that re-signs https every page it opens fails with a certificate error: {error}',
        {
          component: 'worker-sandbox/browser-trust',
          error: error instanceof Error ? error.message : String(error),
        }
      );
      return null;
    }
  })();
  return trustHome;
}
