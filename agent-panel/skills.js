// Bundled agent skills. The playbook lives as a real markdown file under
// skills/<name>/SKILL.md so it can be read, reviewed and edited as a document
// rather than being buried in a prompt string. Feather serves agent-panel/ on
// https://feather.agent/, so fetch reaches these files without a build step.

export const BUNDLED_SKILLS = [
  {
    name: 'feather',
    description:
      'Operating Feather panels and tools: exact arguments, known site URLs, no-proxy blockers, and SportyBet/Betano setup.',
  },
];

const cache = new Map();

function parseSkill(raw, fallbackName) {
  let text = String(raw || '').replace(/^\uFEFF/, '').trim();
  let name = fallbackName;
  let description = '';
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3);
    if (end !== -1) {
      const front = text.slice(3, end);
      for (const line of front.split(/\r?\n/)) {
        const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
        if (!match) continue;
        if (match[1] === 'name') name = match[2].trim();
        if (match[1] === 'description') description = match[2].trim();
      }
      text = text.slice(end + 4).trim();
    }
  }
  return { name, description, content: text };
}

function skillUrl(name, file = '') {
  const cleanName = String(name || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(cleanName)) throw new Error(`Unknown skill name "${name || ''}".`);
  const cleanFile = String(file || '').trim() || 'SKILL.md';
  if (cleanFile.includes('..') || cleanFile.startsWith('/') || cleanFile.startsWith('\\') ||
      !/^[A-Za-z0-9._/-]+$/.test(cleanFile)) {
    throw new Error(`Invalid skill file "${file}".`);
  }
  return new URL(`./skills/${cleanName}/${cleanFile}`, import.meta.url).href;
}

async function readSkillFile(name, file) {
  const url = skillUrl(name, file);
  const key = url;
  if (cache.has(key)) return cache.get(key);
  const promise = (async () => {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Bundled skill "${name}" was not found.`);
    return res.text();
  })();
  cache.set(key, promise);
  try {
    return await promise;
  } catch (err) {
    cache.delete(key);
    throw err;
  }
}

/** Load a bundled skill body. Throws with a clear message when it is unknown. */
export async function loadSkill(name) {
  const cleanName = String(name || '').trim().toLowerCase();
  const known = BUNDLED_SKILLS.some((skill) => skill.name === cleanName);
  if (!known) {
    throw new Error(
      `Unknown bundled skill "${name || ''}". Available: ${BUNDLED_SKILLS.map((s) => s.name).join(', ') || 'none'}.`,
    );
  }
  const raw = await readSkillFile(cleanName, 'SKILL.md');
  return parseSkill(raw, cleanName);
}

/** Load a reference file next to a bundled SKILL.md. */
export async function loadSkillFile(name, file) {
  const cleanName = String(name || '').trim().toLowerCase();
  const known = BUNDLED_SKILLS.some((skill) => skill.name === cleanName);
  if (!known) {
    throw new Error(
      `Unknown bundled skill "${name || ''}". Available: ${BUNDLED_SKILLS.map((s) => s.name).join(', ') || 'none'}.`,
    );
  }
  const cleanFile = String(file || '').trim() || 'SKILL.md';
  const raw = await readSkillFile(cleanName, cleanFile);
  return { file: cleanFile, content: raw.trim() };
}
