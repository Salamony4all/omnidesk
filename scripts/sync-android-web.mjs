import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const outDir = path.join(root, 'phone-app', 'android', 'app', 'src', 'main', 'assets', 'www');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(`Missing ${path.join(distDir, 'index.html')}. Run "npm run build" first.`);
  process.exit(1);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(distDir, outDir, { recursive: true, force: true });

let fileCount = 0;
let totalBytes = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile()) {
      fileCount += 1;
      totalBytes += fs.statSync(full).size;
    }
  }
}

walk(outDir);
console.log(
  `Synced Android standalone web assets: ${fileCount} files (${(totalBytes / 1024).toFixed(1)} KB) -> ${path.relative(root, outDir)}`,
);
