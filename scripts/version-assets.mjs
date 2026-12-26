// Ajoute à index.js et index.css, dans index.html, une version tirée de leur contenu :
// le navigateur ne recharge ces fichiers que lorsqu'ils changent.
// Usage : node scripts/version-assets.mjs [dossier contenant index.html]
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

const dir = process.argv[2] ?? '.';
const htmlPath = join(dir, 'index.html');
let html = await readFile(htmlPath, 'utf8');

for (const asset of ['index.js', 'index.css']) {
    const hash = createHash('sha256').update(await readFile(join(dir, asset))).digest('hex').slice(0, 10);
    const reference = new RegExp(`((?:src|href)="${asset.replace('.', '\\.')})(?:\\?v=[^"]*)?"`);
    if (!reference.test(html)) throw new Error(`Référence à ${asset} introuvable dans ${htmlPath}`);
    html = html.replace(reference, `$1?v=${hash}"`);
    console.log(`${asset}?v=${hash}`);
}

await writeFile(htmlPath, html);
