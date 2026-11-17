const fs = require('fs');
const path = require('path');
for (const pkg of ['sportybet-fast-bet', 'football-goal-alert']) {
  const file = path.join(__dirname, pkg, 'betano-watch.js');
  let src = fs.readFileSync(file, 'utf8');
  const start = src.indexOf('    try {\n      const c = scoreEl.closest', src.indexOf('  function heroContainerOf'));
  const end = src.indexOf('    let node = scoreEl.parentElement;', start);
  if (start < 0 || end < 0) throw Error('container function not found');
  src = src.slice(0, start) + '    // Start at the parent: scoreboard_score itself matches scoreboard selectors\n    // but cannot contain the sibling team names. Find their common ancestor.\n' + src.slice(end);
  src = src.replace('if (realDom && rawScores.length === 0)', 'if (realDom)');
  src = src.replace("rawScores = $$('[data-qa*=", "rawScores = Array.from(new Set(rawScores.concat($$('[data-qa*=");
  src = src.replace('[class*="current-score"]\');', '[class*="current-score"]\'))));');
  // Do not suppress later valid scores in the same box because an earlier
  // candidate was unreadable (e.g. timer or empty score skeleton).
  src = src.replace('        seen.add(box);\n        let home', '        let home');
  src = src.replace('        out.push({ home, away, h: sc.h, a: sc.a, timer });', '        seen.add(box);\n        out.push({ home, away, h: sc.h, a: sc.a, timer });');
  fs.writeFileSync(file, src);
}
const testFile = path.join(__dirname, 'tests/test-betano-watcher.js');
let tests = fs.readFileSync(testFile, 'utf8');
const marker = '// 5. Network stream paths';
const regression = `
for (const watchFile of watchFiles) {
  test(watchFile + ' score element matching scoreboard selector uses team ancestor', () => {
    const { api, registry, sandbox } = loadModule(watchFile);
    sandbox.window.location.pathname = '/live/paok-partizan/95597259/';
    const home = { textContent: 'PAOK' }, away = { textContent: 'FK Partizan' };
    const score = makeEl(); score.textContent = '1 - 1';
    const box = makeEl(); box.textContent = '18:52 PAOK 1 - 1 FK Partizan';
    box.closest = () => null;
    box.querySelector = sel => sel.includes('home') ? home : sel.includes('away') ? away : null;
    score.parentElement = box;
    score.closest = sel => sel.includes('[class*="scoreboard"]') ? score : null;
    registry.qa.set('[data-qa="scoreboard_score"], [data-qa="event-score"], [data-qa="score"]', [score]);
    const result = api.readExactBetanoScoreboard();
    assert(result, 'score must be found without a network snapshot');
    assert.strictEqual(result.score, '1-1');
    assert.strictEqual(result.home, 'PAOK');
    score.textContent = '2 - 1';
    assert.strictEqual(api.readExactBetanoScoreboard().score, '2-1');
  });
}

`;
tests = tests.replace(marker, regression + marker);
fs.writeFileSync(testFile, tests);
