// 回帰テスト：逐次翻訳（話している途中の文も訳して翻訳行を書き換える）
//   node test_live_trans.mjs
// Web Speech API は fake_sr.js，Chrome 内蔵翻訳は下のモックで置き換える（サーバー不要・file:// で開く）
import { chromium } from 'playwright';
const root = new URL('../../', import.meta.url).href;
const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript({ path: 'fake_sr.js' });
await ctx.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push('PAGEERR: ' + e.message));
await p.goto(root + 'index.html'); await p.waitForTimeout(1500);

let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };

// Chrome 内蔵翻訳のモック：80ms かかる・同時実行数と呼び出しを記録
await p.evaluate(() => {
  const log = window.__tl = { calls: [], running: {}, maxConc: 0, fail: false, delay: 80 };
  const tr = window.jimakuApp.engine.translator;
  tr._chrome = {
    isAvailable: true, checkAvailability: async () => true,
    normalizeLanguageCode: c => (/^zh-/i.test(c) ? c : String(c).split('-')[0]),
    preloadLanguagePack: async () => true,
    translate: async (text, s, d) => {
      const isLive = text !== log.full;   // 確定後の全文訳は途中の訳を待たずに走るので，同時実行数は途中の訳だけで数える
      log.calls.push({ text, d, at: Date.now(), isLive });
      if (isLive) { log.running[d] = (log.running[d] || 0) + 1; log.maxConc = Math.max(log.maxConc, log.running[d]); }
      await new Promise(r => setTimeout(r, log.delay));
      if (isLive) log.running[d]--;
      if (log.fail === true || log.fail === text) throw new Error('mock fail');
      return '[' + d + '] ' + text;
    },
  };
  tr.method = 'chrome';
});
const start = async () => { await p.evaluate(() => { const s = document.getElementById('btnStart'); if (!s.hidden) s.click(); }); await p.waitForTimeout(700); };
const setNum = (bind, v) => p.evaluate(([bind, v]) => { const el = document.querySelector('[data-bind="' + bind + '"]'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, [bind, v]);
const setLive = on => p.evaluate(on => { const el = document.querySelector('[data-bind="transLive"]'); if (el.checked !== on) el.click(); }, on);
const shown = () => p.evaluate(() => JSON.parse(JSON.stringify(window.jimakuApp.engine.shown)));
const reset = () => p.evaluate(() => { window.__tl.calls.length = 0; window.__tl.maxConc = 0; });
// 喋っている間，翻訳行の途中結果を 50ms ごとに記録する
const sayAndWatch = async (text, cps = 10) => {
  await p.evaluate(() => { window.__seen = []; window.__watch = setInterval(() => { const s = window.jimakuApp.engine.shown; window.__seen.push({ i0: s[0].interim, i1: s[1].interim, t1: s[1].text, i2: s[2].interim }); }, 50); });
  const ok = await p.evaluate(([text, cps]) => window.__fakeSR.say(text, { cps }), [text, cps]);
  const seen = await p.evaluate(() => { clearInterval(window.__watch); return window.__seen; });
  return { ok, seen };
};
const TEXT = '今日も配信始めていきます，よろしくお願いします';
await p.evaluate(t => { window.__tl.full = t; }, TEXT);

await start();
check('エンジン起動', await p.evaluate(() => window.jimakuApp.engine.running));
check('liveAvailable（モック Chrome 翻訳）', await p.evaluate(() => window.jimakuApp.engine.translator.liveAvailable));

// 0. 既定はオン（2026-11-27 西村指示）
check('0 既定：逐次翻訳はオン', await p.evaluate(() => window.jimakuApp.S.transLive) === true);

// 1. オフ：途中は訳さない・確定後だけ
{
  await setLive(false); await reset();
  const { ok, seen } = await sayAndWatch(TEXT);
  await p.waitForTimeout(400);
  const s = await shown(); const n = await p.evaluate(() => window.__tl.calls.length);
  check('1 オフ：発話できた', ok);
  check('1 オフ：途中の翻訳は出ない', seen.every(x => !x.i1));
  check('1 オフ：翻訳は確定の 1 回だけ', n === 1, 'calls=' + n);
  check('1 オフ：確定訳が出る', s[1].text === '[en] ' + TEXT && !s[1].interim, JSON.stringify(s[1]));
}

// 2. オン：途中から訳が出て書き換わり，確定で全文に置き換わる
{
  await setLive(true); await reset();
  check('2 オン：更新間隔の既定は 1000ms', await p.evaluate(() => window.jimakuApp.S.transLiveInterval) === 1000);
  await setNum('transLiveInterval', 500);
  const { seen } = await sayAndWatch(TEXT);
  const distinct = [...new Set(seen.map(x => x.i1).filter(Boolean))];
  await p.waitForTimeout(400);
  const s = await shown(); const tl = await p.evaluate(() => ({ n: window.__tl.calls.length, maxConc: window.__tl.maxConc, calls: window.__tl.calls }));
  check('2 オン：途中の翻訳が出る', distinct.length >= 2, 'distinct=' + distinct.length + ' 例=' + (distinct[0] || ''));
  check('2 オン：途中の訳は認識途中の文の訳', distinct.every(d => d.startsWith('[en] ') && TEXT.startsWith(d.slice(5))));
  check('2 オン：同時に走る翻訳は 1 本', tl.maxConc === 1, 'maxConc=' + tl.maxConc);
  const lc = tl.calls.filter(c => c.isLive); const gaps = lc.slice(1).map((c, i) => c.at - lc[i].at);
  check('2 オン：翻訳の開始間隔 ≥ 設定した 500ms', gaps.length >= 2 && gaps.every(g => g >= 490), 'gaps=' + gaps.join(','));
  check('2 オン：確定で全文の訳に置き換わる', s[1].text === '[en] ' + TEXT && s[1].interim === '', JSON.stringify(s[1]));
  check('2 オン：認識行も確定', s[0].text === TEXT && s[0].interim === '');
  // 確定後に遅れて届く途中の訳で上書きされない
  await p.waitForTimeout(500);
  const s2 = await shown();
  check('2 オン：確定後に途中の訳が戻ってこない', s2[1].text === '[en] ' + TEXT && s2[1].interim === '');
}

// 3. 2 言語：両方の行に途中の訳が出る
{
  await p.evaluate(() => { const el = document.querySelector('[data-bind="trans.1"]'); el.value = 'ko'; el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await p.waitForTimeout(300); await reset();
  const { seen } = await sayAndWatch(TEXT);
  await p.waitForTimeout(400); const s = await shown();
  check('3 2言語：翻訳2 にも途中の訳', seen.some(x => x.i2 && x.i2.startsWith('[ko] ')) && seen.some(x => x.i1));
  check('3 2言語：両方確定', s[1].text === '[en] ' + TEXT && s[2].text === '[ko] ' + TEXT, JSON.stringify([s[1], s[2]]));
  await p.evaluate(() => { const el = document.querySelector('[data-bind="trans.1"]'); el.value = 'none'; el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await p.waitForTimeout(300);
}

// 4. 確定後の翻訳だけ失敗：途中の訳が確定扱いで残る（印が付いたままにならない）
{
  await reset(); await p.evaluate(t => { window.__tl.fail = t; }, TEXT);
  const { seen } = await sayAndWatch(TEXT);
  await p.waitForTimeout(500); const s = await shown();
  check('4 確定訳が失敗：途中の訳を確定扱いで残す', seen.some(x => x.i1) && s[1].interim === '' && s[1].text.startsWith('[en] '), JSON.stringify(s[1]));
  await p.evaluate(() => { window.__tl.fail = false; });
}

// 5. GAS 方式：途中は訳さない
{
  await p.evaluate(() => { document.querySelector('[data-seg="translationMethod"] [data-val="gas"]').click(); });
  await p.waitForTimeout(300); await reset();
  const live = await p.evaluate(() => window.jimakuApp.engine.translator.liveAvailable);
  const { seen } = await sayAndWatch(TEXT);
  await p.waitForTimeout(300);
  check('5 GAS：liveAvailable=false', live === false);
  check('5 GAS：途中の翻訳は出ない', seen.every(x => !x.i1));
  await p.evaluate(() => { document.querySelector('[data-seg="translationMethod"] [data-val="chrome"]').click(); });
  await p.waitForTimeout(300);
}

// 6. 話している途中で停止：翻訳行に途中の訳が残らない
{
  await start(); await reset();
  const saying = p.evaluate(t => window.__fakeSR.say(t, { cps: 8 }), TEXT);
  await p.waitForTimeout(1200);
  const mid = await shown();
  await p.evaluate(() => window.jimakuApp.stopEngine());
  await saying; await p.waitForTimeout(500);
  const s = await shown();
  check('6 停止：途中までは訳が出ていた', !!mid[1].interim, JSON.stringify(mid[1]));
  check('6 停止：翻訳行に途中の訳が残らない', !s[1].interim, JSON.stringify(s[1]));
}

// 6b. 翻訳が重いとき（1 回 600ms）：かかった時間だけ休むので開始間隔が自動で広がる
{
  const LONG = TEXT + '，今日はのんびりやっていきましょう';
  await start(); await reset(); await p.evaluate(t => { window.__tl.delay = 600; window.__tl.full = t; }, LONG);
  await sayAndWatch(LONG, 8);
  await p.waitForTimeout(900);
  const calls = await p.evaluate(() => window.__tl.calls.filter(c => c.isLive && c.d === 'en'));
  const gaps = calls.slice(1).map((c, i) => c.at - calls[i].at);
  check('6b 重い翻訳：開始間隔が 1.2 秒前後に広がる', gaps.length >= 1 && gaps.every(g => g >= 1150), 'gaps=' + gaps.join(','));
  await p.evaluate(t => { window.__tl.delay = 80; window.__tl.full = t; }, TEXT);
}

// 6c. 更新間隔 2000ms：翻訳行の書き換えが 2 秒に 1 回以下になる
{
  await setNum('transLiveInterval', 2000); await start(); await reset();
  await sayAndWatch(TEXT, 5);
  await p.waitForTimeout(400);
  const calls = await p.evaluate(() => window.__tl.calls.filter(c => c.isLive && c.d === 'en'));
  const gaps = calls.slice(1).map((c, i) => c.at - calls[i].at);
  check('6c 更新間隔 2000ms：開始間隔 ≥ 2 秒', calls.length >= 2 && gaps.every(g => g >= 1990), 'n=' + calls.length + ' gaps=' + gaps.join(','));
  await setNum('transLiveInterval', 500);
}

// 7. オフに戻す：途中の訳は出ない
{
  await setLive(false); await start(); await reset();
  const { seen } = await sayAndWatch(TEXT);
  await p.waitForTimeout(300);
  check('7 オフに戻す：途中の翻訳は出ない', seen.every(x => !x.i1));
}

check('ページエラーなし', errs.length === 0, errs.join(' | '));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
await b.close();
process.exit(fails ? 1 : 0);
