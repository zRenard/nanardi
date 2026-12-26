import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  buildBatch, buildPendingState, connectionOptions, planDeployment, selectTrustedHostKeys,
} from '../scripts/deploy-sftp.mjs';

const key = Buffer.from('fake host key');
const fingerprint = createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
const env = {
  SFTP_SERVER: 'sftp.example.com',
  SFTP_USERNAME: 'example',
  SFTP_PASSWORD: 'example',
  SFTP_HOST_FINGERPRINTS: `SHA256:${fingerprint}`,
};
const file = (name, hash = 'a') => ({ type: 'file', name, size: 1, hash });
const folder = (name) => ({ type: 'folder', name });
const paths = { pendingStatePath: '/tmp/pending', statePath: '/tmp/state', removeLegacyState: true };

test('un secret manquant ou une empreinte invalide empêche le déploiement', () => {
  for (const name of Object.keys(env)) {
    assert.throws(() => connectionOptions({ ...env, [name]: '' }), new RegExp(name));
  }
  assert.throws(() => connectionOptions({ ...env, SFTP_HOST_FINGERPRINTS: 'SHA256:x' }), /fingerprint/);
});

test('seules les clés de serveur vérifiées sont acceptées', () => {
  const good = `sftp.example.com ssh-ed25519 ${key.toString('base64')}`;
  const bad = `sftp.example.com ssh-rsa ${Buffer.from('other').toString('base64')}`;
  assert.equal(selectTrustedHostKeys(`# scan\n${good}\n${bad}\n`, [fingerprint]), `${good}\n`);
  assert.throws(() => selectTrustedHostKeys(bad, [fingerprint]), /SFTP_HOST_FINGERPRINTS/);
});

test('seuls les changements sont envoyés, dans www/nanardi, pages en dernier', () => {
  const local = [file('index.html', 'b'), file('index.js', 'b'), folder('media'), file('media/same.png')];
  const previous = [file('index.html'), file('index.js'), folder('media'), file('media/same.png'), folder('old'), file('old/x.png')];
  const plan = planDeployment(local, previous);
  assert.deepEqual(plan, {
    folders: [], uploads: ['index.js', 'index.html'], deletedFiles: ['old/x.png'], deletedFolders: ['old'],
  });
  assert.equal(buildBatch(plan, paths), [
    'put "/tmp/pending" ".nanardi-deploy-state.json"',
    'put "index.js" "www/nanardi/index.js"',
    'put "index.html" "www/nanardi/index.html"',
    '-rm "www/nanardi/old/x.png"',
    '-rmdir "www/nanardi/old"',
    'put "/tmp/state" ".nanardi-deploy-state.json"',
    '-rm "www/nanardi/.ftp-deploy-sync-state.json"',
    '',
  ].join('\n'));
  assert.equal(buildPendingState(local, previous, plan).find((entry) => entry.name === 'index.js').hash, '');
});

test('les accents et apostrophes sont acceptés, les noms dangereux refusés', () => {
  const names = ['media/tt1/bien-garé.png', "media/tt2/bureau-d'arcade.png"];
  assert.deepEqual(planDeployment([file('index.html'), ...names.map((name) => file(name))], []).uploads.slice(0, 2), names);
  for (const name of ['../x', 'a"b', 'a\nrm b', 'a*', '/x', 'a//b']) {
    assert.throws(() => planDeployment([file('index.html')], [file(name)]), /Unsupported/);
  }
});

test('un dossier local sans index.html annule le déploiement', () => {
  assert.throws(() => planDeployment([], [file('index.html')]), /index\.html/);
});
