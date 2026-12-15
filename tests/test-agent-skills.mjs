import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const files = new Map();
const skillPath = new URL('../agent-panel/skills/feather/SKILL.md', import.meta.url);
files.set(skillPath.href, readFileSync(fileURLToPath(skillPath), 'utf8'));
const locationsPath = new URL('../agent-panel/skills/feather/betano-locations.md', import.meta.url);
files.set(locationsPath.href, readFileSync(fileURLToPath(locationsPath), 'utf8'));
globalThis.fetch = async (url) => {
  const value = files.get(String(url));
  if (value == null) return { ok: false, status: 404, text: async () => '' };
  return { ok: true, text: async () => value };
};

const { loadSkill, loadSkillFile, BUNDLED_SKILLS } = await import('../agent-panel/skills.js');

assert.equal(BUNDLED_SKILLS.some((s) => s.name === 'feather'), true);
const skill = await loadSkill('feather');
assert.equal(skill.name, 'feather');
assert.doesNotMatch(skill.content, /^---/);
assert.match(skill.content, /Betano Nigeria: `https:\/\/www\.betano\.ng\//);
assert.match(skill.content, /set_zoom/);
assert.match(skill.content, /Proxy support/);
assert.match(skill.content, /betano-locations\.md/);
const locations = await loadSkillFile('feather', 'betano-locations.md');
assert.match(locations.content, /https:\/\/www\.betanosports\.be\//);
assert.match(skill.description, /Feather's browser workspace/);

await assert.rejects(() => loadSkill('does-not-exist'), /Unknown bundled skill/);
await assert.rejects(() => loadSkillFile('feather', '../provider.js'), /Invalid skill file/);
console.log('Bundled agent skills passed.');
