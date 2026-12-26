// Génère les vignettes (thumbs/) et les grandes images (large/) en WebP, ainsi que la liste des images par film (media-manifest.json).
// Les originaux de media/ ne sont jamais modifiés. Seuls les fichiers manquants ou périmés sont régénérés.
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mediaDir = join(root, 'media');

const IMAGE = /\.(jpe?g|png|gif|webp)$/i;
// Par ordre de préférence
const POSTERS = ['poster.jpg', 'poster.png', 'goodenough.jpg', 'goodenough.png'];
// Deux fois la taille affichée (voir index.css), pour les écrans haute densité
const POSTER_SIZE = { width: 200, withoutEnlargement: true };
const IMAGE_SIZE = { width: 100, height: 150, fit: 'cover' };
const THUMB_QUALITY = 78;
const LARGE_QUALITY = 82;

// Date d'ajout de chaque image dans git : contrairement aux dates de fichiers, elle survit au checkout de la CI.
function readAddedDates() {
    const dates = new Map();
    try {
        const log = execFileSync('git', [
            '-c', 'core.quotepath=off', 'log', '--no-renames', '--diff-filter=A',
            '--name-only', '--format=@%ct', '--', 'media'
        ], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        let current = 0;
        for (const line of log.split('\n')) {
            if (line.startsWith('@')) current = Number(line.slice(1));
            else if (line && !dates.has(line)) dates.set(line, current);
        }
    } catch (error) {
        console.warn(`Historique git indisponible, tri par nom : ${error.message}`);
    }
    return dates;
}

async function mtime(path) {
    try {
        return (await stat(path)).mtimeMs;
    } catch {
        return 0;
    }
}

const addedDates = readAddedDates();
const collator = new Intl.Collator('fr', { numeric: true });
const manifest = {};
const jobs = [];

const films = (await readdir(mediaDir, { withFileTypes: true })).filter((entry) => entry.isDirectory());
for (const { name: id } of films) {
    const files = (await readdir(join(mediaDir, id))).filter((file) => IMAGE.test(file));
    const poster = POSTERS.find((name) => files.includes(name)) ?? null;
    // Une image pas encore commitée est la plus récente
    const addedAt = (file) => addedDates.get(`media/${id}/${file}`) ?? Infinity;
    const images = files
        .filter((file) => !POSTERS.includes(file))
        .map((file) => ({ file, date: addedAt(file) }))
        .sort((a, b) => (a.date === b.date ? collator.compare(a.file, b.file) : a.date - b.date))
        .map(({ file }) => file);

    manifest[id] = { poster, images };
    for (const file of poster ? [poster, ...images] : images) {
        const size = file === poster ? POSTER_SIZE : IMAGE_SIZE;
        jobs.push({ dir: 'thumbs', id, file, size, quality: THUMB_QUALITY });
        // Les GIF, souvent animés, s'ouvrent dans leur version d'origine (voir largeUrl dans index.js)
        if (!/\.gif$/i.test(file)) jobs.push({ dir: 'large', id, file, quality: LARGE_QUALITY });
    }
}

const targetOf = ({ dir, id, file }) => join(root, dir, id, `${file}.webp`);

// Supprime les fichiers générés dont l'original a disparu
const expected = new Set(jobs.map(targetOf));
for (const dir of ['thumbs', 'large']) {
    await Promise.all(Object.keys(manifest).map((id) => mkdir(join(root, dir, id), { recursive: true })));
    for (const entry of await readdir(join(root, dir), { recursive: true, withFileTypes: true })) {
        const path = join(entry.parentPath, entry.name);
        if (entry.isFile() && !expected.has(path)) await rm(path);
    }
}

let generated = 0;
let failed = 0;
const queue = [...jobs];
await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
        const source = join(mediaDir, job.id, job.file);
        const target = targetOf(job);
        if (await mtime(target) > await mtime(source)) continue;
        try {
            const image = sharp(source).rotate();
            if (job.size) image.resize(job.size);
            await image.webp({ quality: job.quality }).toFile(target);
            generated++;
        } catch (error) {
            // Le site se rabat sur l'original quand le fichier manque
            failed++;
            console.warn(`Conversion impossible (${job.dir}) pour media/${job.id}/${job.file} : ${error.message}`);
        }
    }
}));

await writeFile(join(root, 'media-manifest.json'), JSON.stringify(manifest));
console.log(`${films.length} films, ${jobs.length} fichiers WebP : ${generated} générés, ${failed} en échec.`);
