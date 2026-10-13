// Regenerates assets/i18n/sw.json from the web app's driver copy so the
// mobile and web driver experiences share one Swahili vocabulary.
//   node tool/export_sw.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, '../../frontend/src/i18n/fleetDriverCopy.js');
const temp = join(tmpdir(), `fleetDriverCopy.${Date.now()}.mjs`);
writeFileSync(temp, `${readFileSync(source, 'utf8')}\nexport { SW as __SW, CODE_SW as __CODE_SW };\n`);
const mod = await import(pathToFileURL(temp).href);
writeFileSync(join(here, '../assets/i18n/sw.json'), JSON.stringify({ text: mod.__SW, codes: mod.__CODE_SW }, null, 1));
console.log(`Exported ${Object.keys(mod.__SW).length} phrases and ${Object.keys(mod.__CODE_SW).length} codes`);
