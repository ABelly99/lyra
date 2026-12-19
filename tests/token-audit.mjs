// Fails if a component rule uses a raw color instead of a token (see DESIGN.md).
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
const lines = css.split('\n');
let inRoot = false;
let depth = 0;
const problems = [];
lines.forEach((line, i) => {
  if (/^:root\s*\{/.test(line)) inRoot = true;
  const opens = (line.match(/\{/g) || []).length;
  const closes = (line.match(/\}/g) || []).length;
  const raw = line.match(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d|hsla?\(\s*\d/i);
  if (!inRoot && raw && !/^\s*\/\*/.test(line)) problems.push(`css/app.css:${i + 1}  ${raw[0]}  → use a --c-* / --ds-* token`);
  depth += opens - closes;
  if (inRoot && depth === 0) inRoot = false;
});
if (problems.length) {
  console.error(`Token audit: ${problems.length} raw color(s)\n` + problems.join('\n'));
  process.exit(1);
}
console.log('Token audit: clean');
