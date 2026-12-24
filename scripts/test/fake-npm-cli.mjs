// Stands in for npm: it "installs" the fake wrangler and links the real QR library.
import { mkdirSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.argv[2] !== 'ci') process.exit(1);
const bin = join(process.cwd(), 'node_modules', 'wrangler', 'bin');
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, 'wrangler.js'), `import(${JSON.stringify(pathToFileURL(process.env.FAKE_WRANGLER).href)});\n`);
const qr = join(process.cwd(), 'node_modules', 'qrcode');
// A junction needs no special rights on Windows.
if (!existsSync(qr)) symlinkSync(process.env.REAL_QRCODE, qr, 'junction');
