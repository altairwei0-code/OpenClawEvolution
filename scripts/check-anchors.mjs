#!/usr/bin/env node
// Static consistency check for the Control UI anchor table in evolution.js.
// Fails when:
//   - a table entry has no usable selector,
//   - anchorEl/anchorAll/anchorClosest references an unknown anchor name,
//   - OC_ANCHOR_REQUIRED references an unknown anchor name,
//   - business code still queries a tabled upstream selector directly.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "webui", "overlay", "evolution.js");
const src = fs.readFileSync(file, "utf8");

const m = src.match(/\/\/ <oc-anchors:start>([\s\S]*?)\/\/ <oc-anchors:end>/);
if (!m) {
  console.error("check-anchors: <oc-anchors:start/end> block not found in evolution.js");
  process.exit(1);
}
const block = m[1];
const rest = src.slice(0, m.index) + src.slice(m.index + m[0].length);
const errors = [];

// 1) Parse anchor table entries (one "name: [..]" per line, as kept in the file).
const table = new Map();
for (const line of block.split(/\r?\n/)) {
  const lm = line.match(/^\s*([A-Za-z0-9_]+):\s*\[(.*)\]\s*,?\s*$/);
  if (!lm) continue;
  const name = lm[1];
  if (name === "OC_ANCHOR_REQUIRED") continue;
  const selectors = [...lm[2].matchAll(/"((?:\\.|[^"\\])*)"/g)].map((x) => x[1]);
  if (!selectors.length || selectors.some((s) => !s.trim())) {
    errors.push(`anchor "${name}" has an empty selector list`);
  }
  if (table.has(name)) errors.push(`anchor "${name}" is defined twice`);
  table.set(name, selectors);
}

// 2) Required anchors per route.
const reqBlock = block.match(/OC_ANCHOR_REQUIRED\s*=\s*\{([\s\S]*?)\};/);
if (!reqBlock) {
  errors.push("OC_ANCHOR_REQUIRED not found");
} else {
  for (const rm of reqBlock[1].matchAll(/(?:"([^"]+)"|([A-Za-z0-9_]+)):\s*\[([^\]]*)\]/g)) {
    const route = rm[1] || rm[2];
    const names = [...rm[3].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    if (!names.length) errors.push(`OC_ANCHOR_REQUIRED["${route}"] is empty`);
    for (const n of names) {
      if (!table.has(n)) errors.push(`OC_ANCHOR_REQUIRED["${route}"] references unknown anchor "${n}"`);
    }
  }
}

// 3) Every anchor* call must reference a defined anchor.
const used = new Set();
for (const cm of rest.matchAll(/anchor(?:El|All)\(\s*["']([A-Za-z0-9_]+)["']/g)) {
  used.add(cm[1]);
  if (!table.has(cm[1])) errors.push(`anchorEl/anchorAll uses unknown anchor "${cm[1]}"`);
}
for (const cm of rest.matchAll(/anchorClosest\([^,]+,\s*["']([A-Za-z0-9_]+)["']/g)) {
  used.add(cm[1]);
  if (!table.has(cm[1])) errors.push(`anchorClosest uses unknown anchor "${cm[1]}"`);
}

// 4) No direct querySelector/querySelectorAll/closest calls may use a class or
//    custom tag that is owned by the anchor table.
const tokens = new Set();
for (const sels of table.values()) {
  for (const sel of sels) {
    for (const tm of sel.matchAll(/\.([A-Za-z_][\w-]*)/g)) tokens.add(tm[1]);
    for (const tm of sel.matchAll(/\b(openclaw-[A-Za-z0-9_-]+)/g)) tokens.add(tm[1]);
  }
}
let direct = 0;
for (const cm of rest.matchAll(/\.(?:querySelector|querySelectorAll|closest)\(\s*(["'])(.*?)\1\s*\)/g)) {
  const sel = cm[2];
  const left = sel.replace(/\[[^\]]*\]/g, "");
  const hit = [...left.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((x) => x[1]).filter((t) => tokens.has(t));
  for (const h of hit) {
    direct++;
    errors.push(`direct upstream selector outside the anchor table: "${sel.slice(0, 80)}" (token .${h})`);
  }
}

if (errors.length) {
  for (const e of errors) console.error("check-anchors: " + e);
  console.error(`check-anchors: FAILED (${errors.length} error${errors.length === 1 ? "" : "s"})`);
  process.exit(1);
}
console.log(
  `check-anchors: OK — ${table.size} anchors, ${used.size} referenced by code, ` +
    `0 direct upstream selector calls outside the table`
);
