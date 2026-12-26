// Incremental SFTP deployment with the system OpenSSH client (no external library).
// Usage: node scripts/deploy-sftp.mjs <local directory>
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const REMOTE_ROOT = 'www/nanardi';
// Outside the web root, so it is never served.
const STATE_FILE = '.nanardi-deploy-state.json';
// Written in the web root by the former FTP action.
const LEGACY_STATE_FILE = `${REMOTE_ROOT}/.ftp-deploy-sync-state.json`;

function requiredEnv(env, name) {
  if (!env[name]) throw new Error(`Missing GitHub secret: ${name}`);
  return env[name];
}

export function parseFingerprints(value) {
  return String(value).split(',').map((fingerprint) => {
    const match = /^SHA256:([A-Za-z0-9+/]{43})=?$/.exec(fingerprint.trim());
    if (!match) throw new Error('Invalid SFTP fingerprint: expected SHA256:...');
    return match[1];
  });
}

export function connectionOptions(env) {
  const options = {
    host: requiredEnv(env, 'SFTP_SERVER').trim(),
    port: String(env.SFTP_PORT || 22),
    username: requiredEnv(env, 'SFTP_USERNAME').trim(),
    fingerprints: parseFingerprints(requiredEnv(env, 'SFTP_HOST_FINGERPRINTS')),
  };
  requiredEnv(env, 'SFTP_PASSWORD');
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(options.host)) throw new Error('Invalid SFTP_SERVER: expected a host name only.');
  if (!/^[a-z0-9_][a-z0-9_.@-]*$/i.test(options.username)) throw new Error('Invalid SFTP_USERNAME.');
  if (!/^\d+$/.test(options.port)) throw new Error('Invalid SFTP_PORT.');
  return options;
}

// Keeps only the scanned host keys whose fingerprint was verified beforehand.
export function selectTrustedHostKeys(scanOutput, fingerprints) {
  const trusted = String(scanOutput).split(/\r?\n/).filter((line) => {
    const [host, type, key] = line.split(' ');
    if (!host || host.startsWith('#') || !type || !key) return false;
    const fingerprint = createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '');
    return fingerprints.includes(fingerprint);
  });
  if (!trusted.length) throw new Error('The SFTP server key matches none of SFTP_HOST_FINGERPRINTS.');
  return `${trusted.join('\n')}\n`;
}

// Names are written in an sftp batch file, and some come from the remote state.
function assertSafeName(name) {
  if (!/^[\p{L}\p{M}\p{N}_.+-][\p{L}\p{M}\p{N}_.+' /-]*$/u.test(name) || name.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Unsupported file name for deployment: ${JSON.stringify(name)}`);
  }
}

export function planDeployment(localEntries, previousEntries) {
  [...localEntries, ...previousEntries].forEach((entry) => assertSafeName(entry.name));
  if (!localEntries.some((entry) => entry.type === 'file' && entry.name === 'index.html')) {
    throw new Error('index.html is missing from the local directory: deployment cancelled.');
  }

  const local = new Map(localEntries.map((entry) => [entry.name, entry]));
  const previous = new Map(previousEntries.map((entry) => [entry.name, entry]));
  const isFile = (entry) => entry.type === 'file';
  const isFolder = (entry) => entry.type === 'folder';
  const byName = (a, b) => (a < b ? -1 : Number(a > b));
  const names = (entries, filter) => entries.filter(filter).map((entry) => entry.name).sort(byName);

  const uploads = names(localEntries, (entry) => isFile(entry) && previous.get(entry.name)?.hash !== entry.hash);
  return {
    folders: names(localEntries, (entry) => isFolder(entry) && !previous.has(entry.name)),
    // Pages last: they reference the other files.
    uploads: [...uploads.filter((name) => !name.endsWith('.html')), ...uploads.filter((name) => name.endsWith('.html'))],
    deletedFiles: names(previousEntries, (entry) => isFile(entry) && !local.has(entry.name)),
    // Deepest first.
    deletedFolders: names(previousEntries, (entry) => isFolder(entry) && !local.has(entry.name)).reverse(),
  };
}

// While files are being changed, the remote state marks them as unknown: an interrupted
// deployment is then completed by the next one, even after a revert.
export function buildPendingState(localEntries, previousEntries, plan) {
  const uploads = new Set(plan.uploads);
  const folders = new Set(plan.folders);
  const local = new Set(localEntries.map((entry) => entry.name));
  return [
    ...localEntries.filter((entry) => !folders.has(entry.name))
      .map((entry) => (uploads.has(entry.name) ? { ...entry, hash: '' } : entry)),
    ...previousEntries.filter((entry) => !local.has(entry.name)),
  ];
}

// A leading "-" lets sftp continue when the command fails (folder already present, file already gone).
export function buildBatch(plan, { pendingStatePath, statePath, removeLegacyState }) {
  const remote = (name) => `"${REMOTE_ROOT}/${name}"`;
  return [
    `put "${pendingStatePath}" "${STATE_FILE}"`,
    ...plan.folders.map((name) => `-mkdir ${remote(name)}`),
    ...plan.uploads.map((name) => `put "${name}" ${remote(name)}`),
    ...plan.deletedFiles.map((name) => `-rm ${remote(name)}`),
    ...plan.deletedFolders.map((name) => `-rmdir ${remote(name)}`),
    `put "${statePath}" "${STATE_FILE}"`,
    ...(removeLegacyState ? [`-rm "${LEGACY_STATE_FILE}"`] : []),
    '',
  ].join('\n');
}

async function hashFile(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function listLocalEntries(rootDir, relativeDir = '') {
  const entries = [];
  for (const entry of await fs.readdir(path.join(rootDir, relativeDir), { withFileTypes: true })) {
    if (entry.name.startsWith('.git') || entry.name === 'node_modules') continue;
    const name = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      entries.push({ type: 'folder', name }, ...await listLocalEntries(rootDir, name));
    } else if (entry.isFile()) {
      const filePath = path.join(rootDir, name);
      entries.push({ type: 'file', name, size: (await fs.stat(filePath)).size, hash: await hashFile(filePath) });
    }
  }
  return entries;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${command} failed (exit ${code}): ${stderr.trim().split('\n').slice(-5).join('\n')}`));
    });
  });
}

async function readState(filePath) {
  let source;
  try {
    source = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const { data } = JSON.parse(source);
  if (!Array.isArray(data)) throw new Error('Unreadable remote deployment state.');
  return data;
}

async function deploy(localDir, env) {
  const options = connectionOptions(env);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'deploy-sftp-'));
  const temp = (name) => path.join(tempDir, name);

  try {
    const scan = await run('ssh-keyscan', ['-T', '20', '-p', options.port, options.host]);
    await fs.writeFile(temp('known_hosts'), selectTrustedHostKeys(scan, options.fingerprints));
    // ssh asks this script for the password, which stays in the environment.
    await fs.writeFile(temp('askpass.sh'), '#!/bin/sh\nprintf \'%s\\n\' "$SFTP_PASSWORD"\n', { mode: 0o700 });

    const sftp = async (batch, cwd) => {
      await fs.writeFile(temp('batch'), batch);
      await run('sftp', [
        '-oBatchMode=no', // "-b" alone would disable password authentication.
        `-oUserKnownHostsFile=${temp('known_hosts')}`,
        '-oStrictHostKeyChecking=yes',
        '-oPubkeyAuthentication=no',
        '-oNumberOfPasswordPrompts=1',
        '-oConnectTimeout=20',
        '-oServerAliveInterval=15',
        `-oUser=${options.username}`,
        '-P', options.port,
        '-b', temp('batch'),
        options.host,
      ], { cwd, env: { ...env, SSH_ASKPASS: temp('askpass.sh'), SSH_ASKPASS_REQUIRE: 'force' } });
    };

    await sftp(`-get "${STATE_FILE}" "state"\n-get "${LEGACY_STATE_FILE}" "legacy-state"\n`, tempDir);
    const legacyState = await readState(temp('legacy-state'));
    const previousEntries = await readState(temp('state')) || legacyState || [];
    if (!previousEntries.length) process.stdout.write('No remote state: every file will be uploaded.\n');

    const localEntries = await listLocalEntries(localDir);
    const plan = planDeployment(localEntries, previousEntries);
    const writeState = (name, data) => fs.writeFile(temp(name), JSON.stringify({ version: '1.0.0', data }));
    await writeState('pending-state', buildPendingState(localEntries, previousEntries, plan));
    await writeState('new-state', localEntries);

    process.stdout.write(`Uploading ${plan.uploads.length} file(s), deleting ${plan.deletedFiles.length}.\n`);
    await sftp(buildBatch(plan, {
      pendingStatePath: temp('pending-state'),
      statePath: temp('new-state'),
      removeLegacyState: Boolean(legacyState),
    }), localDir);
    process.stdout.write('Deployment complete.\n');
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/deploy-sftp.mjs <local directory>');
    await deploy(path.resolve(process.argv[2]), process.env);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
