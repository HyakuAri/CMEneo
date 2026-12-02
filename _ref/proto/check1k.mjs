import { pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
globalThis.crypto ??= webcrypto;
const root = 'D:/git工作目录/CitiesMapEditor/_ref/ofmp-main/ofoa-OFMP-569f201/';
const { validateProject } = await import(pathToFileURL(root + 'src/editor/model/model.js').href);

const raw = JSON.parse(fs.readFileSync('D:/git工作目录/CitiesMapEditor/_ref/proto/out_1k.ofmp', 'utf8'));
const repairs = [];
let p;
try {
  p = validateProject(structuredClone(raw), { tolerant: true, onRepair: (k) => repairs.push(k) });
} catch (e) {
  console.log('REJECTED:', e.message);
  process.exit(1);
}
const cat = {};
for (const f of p.features) cat[f.category] = (cat[f.category] || 0) + 1;
const orphan = p.features.filter(f => f.nodes.some(n => !p.nodes[n])).length;
const dup = p.features.filter(f => new Set(f.nodes).size !== f.nodes.length).length;
console.log(JSON.stringify({
  ok: true,
  features_in: raw.features.length,
  features_out: p.features.length,
  nodes: Object.keys(p.nodes).length,
  repairs: repairs.length,
  repair_sample: repairs.slice(0, 6),
  missing_node_refs: orphan,
  self_loops: dup,
  cat,
}, null, 1));
