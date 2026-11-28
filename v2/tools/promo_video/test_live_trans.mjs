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
      return '[' + d + '] ' + [...text].join(' ');   // 1 文字 = 1 語として返す（末尾 2 語を隠す動きを確かめるため）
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
const waitHold = async () => { const w = await p.evaluate(() => window.jimakuApp.live.holdUntil - Date.now()); if (w > 0) await p.waitForTimeout(w + 50); };
const sayAndWatch = async (text, cps = 10) => {
  await waitHold();   // 前の確定訳の最低表示時間が過ぎてから話す
  await p.evaluate(() => { window.__seen = []; window.__watch = setInterval(() => { const s = window.jimakuApp.engine.shown; window.__seen.push({ i0: s[0].interim, i1: s[1].interim, t1: s[1].text, i2: s[2].interim }); }, 50); });
  const ok = await p.evaluate(([text, cps]) => window.__fakeSR.say(text, { cps }), [text, cps]);
  const seen = await p.evaluate(() => { clearInterval(window.__watch); return window.__seen; });
  return { ok, seen };
};
const TEXT = '今日も配信始めていきます，よろしくお願いします';
const TR = (d, t) => '[' + d + '] ' + [...t].join(' ');   // モックの訳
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
  check('1 オフ：確定訳が出る', s[1].text === TR('en', TEXT) && !s[1].interim, JSON.stringify(s[1]));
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
  check('2 オン：途中の訳は認識途中の文の訳', distinct.every(d => d.startsWith('[en] ') && TR('en', TEXT).startsWith(d)));
  const liveFull = tl.calls.filter(c => c.isLive).map(c => TR('en', c.text));
  check('2 オン：途中の訳は末尾 2 語を隠して出す', distinct.every(d => liveFull.some(f => f.split(' ').slice(0, -2).join(' ') === d)) && distinct.every(d => !liveFull.includes(d)), '例=' + distinct[distinct.length - 1]);
  check('2 オン：同時に走る翻訳は 1 本', tl.maxConc === 1, 'maxConc=' + tl.maxConc);
  const lc = tl.calls.filter(c => c.isLive); const gaps = lc.slice(1).map((c, i) => c.at - lc[i].at);
  check('2 オン：翻訳の開始間隔 ≥ 設定した 500ms', gaps.length >= 2 && gaps.every(g => g >= 490), 'gaps=' + gaps.join(','));
  check('2 オン：確定で全文の訳に置き換わる', s[1].text === TR('en', TEXT) && s[1].interim === '', JSON.stringify(s[1]));
  check('2 オン：認識行も確定', s[0].text === TEXT && s[0].interim === '');
  // 確定後に遅れて届く途中の訳で上書きされない
  await p.waitForTimeout(500);
  const s2 = await shown();
  check('2 オン：確定後に途中の訳が戻ってこない', s2[1].text === TR('en', TEXT) && s2[1].interim === '');
}

// 3. 2 言語：両方の行に途中の訳が出る
{
  await p.evaluate(() => { const el = document.querySelector('[data-bind="trans.1"]'); el.value = 'ko'; el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await p.waitForTimeout(300); await reset();
  const { seen } = await sayAndWatch(TEXT);
  await p.waitForTimeout(400); const s = await shown();
  check('3 2言語：翻訳2 にも途中の訳', seen.some(x => x.i2 && x.i2.startsWith('[ko] ')) && seen.some(x => x.i1));
  check('3 2言語：両方確定', s[1].text === TR('en', TEXT) && s[2].text === TR('ko', TEXT), JSON.stringify([s[1], s[2]]));
  await p.evaluate(() => { const el = document.querySelector('[data-bind="trans.1"]'); el.value = 'none'; el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await p.waitForTimeout(300);
}

// 4. 確定後の翻訳だけ失敗：途中の訳が確定扱いで残る（印が付いたままにならない）
{
  await reset(); await p.evaluate(t => { window.__tl.fail = t; }, TEXT);
  const { seen } = await sayAndWatch(TEXT);
  await p.waitForTimeout(500); const s = await shown();
  check('4 確定訳が失敗：途中の訳を確定扱いで残す', seen.some(x => x.i1) && s[1].interim === '' && s[1].text.startsWith('[en] '), JSON.stringify(s[1]));
  const lastI = seen.map(x => x.i1).filter(Boolean).pop() || '';
  check('4 確定訳が失敗：残すのは隠していない全文', s[1].text.startsWith(lastI) && s[1].text.split(' ').length === lastI.split(' ').length + 2, s[1].text.length + ' vs ' + lastI.length);
  await p.evaluate(() => { window.__tl.fail = false; });
}

// 5. GAS 方式：既定では途中は訳さない．注意の確認で OK した人だけオン（2026-11-28 西村指示）
{
  await p.evaluate(() => {
    const tr = window.jimakuApp.engine.translator;
    window.__gas = [];
    tr._gas = async (text, s, d) => { window.__gas.push({ text, d, at: Date.now(), isLive: text !== window.__tl.full }); await new Promise(r => setTimeout(r, 80)); return '[gas-' + d + '] ' + [...text].join(' '); };
    const k = document.querySelector('[data-bind="gasKey"]'); k.value = 'dummy'; k.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-seg="translationMethod"] [data-val="gas"]').click();
  });
  await p.waitForTimeout(300); await reset();
  const st = await p.evaluate(() => ({ via: window.jimakuApp.engine.translator.liveVia, avail: window.jimakuApp.engine.translator.liveAvailable, gasOn: window.jimakuApp.S.transLiveGas, chromeOn: window.jimakuApp.S.transLive,
    lblC: document.getElementById('lblTransLive').hidden, lblG: document.getElementById('lblTransLiveGas').hidden, chk: document.querySelector('[data-bind="transLiveGas"]').checked }));
  check('5 GAS：liveVia=gas・liveAvailable=false', st.via === 'gas' && st.avail === false);
  check('5 GAS：逐次翻訳は既定オフ（Chrome 側のオンは引き継がない）', st.gasOn === false && st.chk === false && st.chromeOn === true);
  check('5 GAS：GAS 用のチェックに切り替わる', st.lblC === true && st.lblG === false);
  {
    const { seen } = await sayAndWatch(TEXT);
    await p.waitForTimeout(400); const s = await shown(); const g = await p.evaluate(() => window.__gas.slice());
    check('5 GAS オフ：途中の翻訳は出ない', seen.every(x => !x.i1));
    check('5 GAS オフ：GAS の呼び出しは確定の 1 回だけ', g.length === 1 && !g[0].isLive, 'calls=' + g.length);
    check('5 GAS オフ：確定訳が出る', s[1].text === TR('gas-en', TEXT), JSON.stringify(s[1]));
  }
  // 注意の確認でキャンセル → オフのまま
  let msg = '';
  p.once('dialog', d => { msg = d.message(); d.dismiss(); });
  await p.evaluate(() => document.querySelector('[data-bind="transLiveGas"]').click());
  await p.waitForTimeout(400);
  const c1 = await p.evaluate(() => ({ on: window.jimakuApp.S.transLiveGas, chk: document.querySelector('[data-bind="transLiveGas"]').checked, saved: window.jimakuApp.store.data.presets[window.jimakuApp.store.data.current].settings.transLiveGas }));
  check('5 GAS：オンにしようとすると注意が出る（回数制限・Chrome内蔵への切り替え案内）', /回数制限/.test(msg) && /Chrome内蔵/.test(msg), msg.slice(0, 40));
  check('5 GAS：キャンセルならオフのまま（保存値も）', c1.on === false && c1.chk === false && !c1.saved, JSON.stringify(c1));
  // OK → オン．途中の訳が出る・開始間隔は 2 秒以上（設定が 500ms でも）
  p.once('dialog', d => d.accept());
  await p.evaluate(() => document.querySelector('[data-bind="transLiveGas"]').click());
  await p.waitForTimeout(400);
  check('5 GAS：OK ならオン', await p.evaluate(() => window.jimakuApp.S.transLiveGas === true && document.querySelector('[data-bind="transLiveGas"]').checked));
  {
    await p.evaluate(() => { window.__gas.length = 0; });
    const { seen } = await sayAndWatch(TEXT, 4);
    await p.waitForTimeout(400); const s = await shown(); const g = await p.evaluate(() => window.__gas.slice());
    const lc = g.filter(c => c.isLive); const gaps = lc.slice(1).map((c, i) => c.at - lc[i].at);
    check('5 GAS オン：途中の翻訳が出る', seen.some(x => x.i1 && x.i1.startsWith('[gas-en] ')));
    check('5 GAS オン：開始間隔 ≥ 2 秒（設定 500ms でも）', lc.length >= 2 && gaps.every(x => x >= 1990), 'n=' + lc.length + ' gaps=' + gaps.join(','));
    check('5 GAS オン：確定で全文の訳に置き換わる', s[1].text === TR('gas-en', TEXT) && s[1].interim === '', JSON.stringify(s[1]));
  }
  // オフに戻すときは注意を出さない
  let asked = false; const h = d => { asked = true; d.dismiss(); }; p.on('dialog', h);
  await p.evaluate(() => document.querySelector('[data-bind="transLiveGas"]').click());
  await p.waitForTimeout(300); p.off('dialog', h);
  check('5 GAS：オフに戻すときは注意なし', !asked && await p.evaluate(() => window.jimakuApp.S.transLiveGas === false));
  // Chrome 内蔵に戻す：元のチェック（オン）がそのまま働く
  await p.evaluate(() => { document.querySelector('[data-seg="translationMethod"] [data-val="chrome"]').click(); });
  await p.waitForTimeout(300);
  const back = await p.evaluate(() => ({ via: window.jimakuApp.engine.translator.liveVia, on: window.jimakuApp.S.transLive, lblC: document.getElementById('lblTransLive').hidden, lblG: document.getElementById('lblTransLiveGas').hidden }));
  check('5 Chrome 内蔵に戻す：逐次翻訳はオンのまま', back.via === 'chrome' && back.on === true && back.lblC === false && back.lblG === true, JSON.stringify(back));
}

// 6. 話している途中で停止：翻訳行に途中の訳が残らない
{
  await start(); await reset(); await waitHold();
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

// 8. 確定訳の最低表示時間：続けて話しても，前の文の確定訳はしばらく上書きされない
{
  await setLive(true); await setNum('transLiveInterval', 500); await start(); await reset();
  await sayAndWatch(TEXT); await p.waitForTimeout(300);
  const s0 = await shown(); const hold = await p.evaluate(() => window.jimakuApp.live.holdUntil - Date.now());
  check('8 最低表示：確定訳が出て，表示時間が設定される（1〜3 秒）', s0[1].text === TR('en', TEXT) && hold > 500 && hold <= 3000, 'hold=' + hold);
  await p.evaluate(() => { window.__seen2 = []; const t0 = Date.now(); window.__w2 = setInterval(() => { const s = window.jimakuApp.engine.shown; window.__seen2.push({ at: Date.now() - t0, i0: s[0].interim, i1: s[1].interim, t1: s[1].text }); }, 50); });
  const NEXT = '次はゲームの話をしていこうと思いますが，その前にお知らせがあります';
  await p.evaluate(t => { window.__tl.full = t; }, NEXT);
  await p.evaluate(t => window.__fakeSR.say(t, { cps: 6 }), NEXT);   // 待たずにすぐ話す
  await p.waitForTimeout(400);
  const seen = await p.evaluate(() => { clearInterval(window.__w2); return window.__seen2; });
  const s = await shown();
  const during = seen.filter(x => x.at < hold - 150), after = seen.filter(x => x.at > hold + 700);
  check('8 最低表示：その間は前の確定訳のまま（認識行は次の文に進む）', during.length > 5 && during.every(x => x.t1 === TR('en', TEXT) && !x.i1) && during.some(x => x.i0), 'n=' + during.length);
  const first = seen.find(x => x.i1);
  check('8 最低表示：時間が過ぎたら途中の訳に切り替わる', !!first && first.at >= hold - 100 && first.at <= hold + 700 && after.some(x => x.i1), 'first=' + (first && first.at) + ' hold=' + hold);
  check('8 最低表示：次の確定訳は待たずに出る', s[1].text === TR('en', NEXT) && !s[1].interim, JSON.stringify(s[1]).slice(0, 60));
  await p.evaluate(t => { window.__tl.full = t; }, TEXT);
}

check('ページエラーなし', errs.length === 0, errs.join(' | '));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
await b.close();
process.exit(fails ? 1 : 0);
