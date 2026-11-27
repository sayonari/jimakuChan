// 回帰テスト：逐次翻訳の既定オン（defaultsRev 3）．既存利用者の保存値も一度だけオンにそろえ，その後のオフは尊重する
//   node test_live_default.mjs   （サーバー不要・file:// で開く）
import { chromium } from 'playwright';
const root = new URL('../../', import.meta.url).href;
const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript({ path: 'fake_sr.js' });
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push('PAGEERR: ' + e.message));
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const open = async () => { await p.goto(root + 'index.html'); await p.waitForTimeout(1200); };
const live = () => p.evaluate(() => ({ S: window.jimakuApp.S.transLive, box: document.querySelector('[data-bind="transLive"]').checked }));
const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem('jimakuChan_v2_presets')));

// 1. 初めての利用者
await open();
let v = await live(); check('1 新規：オン', v.S === true && v.box === true, JSON.stringify(v));

// 2. 既存利用者（rev2・色々設定済み・transLive:false が保存されている／キーが無いプリセットもある）
await p.evaluate(() => {
  const d = JSON.parse(localStorage.getItem('jimakuChan_v2_presets'));
  d.defaultsRev = 2;
  d.presets.default.settings = Object.assign({}, window.jimakuApp.S, { transLive: false, transLiveInterval: 2000, fontSize: 77 });
  d.presets.mine = { name: 'じぶん用', settings: { transLive: false }, builtin: false, lastModified: null };
  d.presets.old = { name: '古い', settings: { fontSize: 50 }, builtin: false, lastModified: null };
  d.current = 'default';
  localStorage.setItem('jimakuChan_v2_presets', JSON.stringify(d));
});
await open();
v = await live(); let d = await stored();
check('2 既存：更新後はオン', v.S === true && v.box === true, JSON.stringify(v));
check('2 既存：他のプリセットもオン', d.presets.mine.settings.transLive === true && d.presets.default.settings.transLive === true);
check('2 既存：キーの無いプリセットは既定（オン）で読める', await p.evaluate(() => new JimakuPresets.PresetStore().get('old').transLive) === true);
check('2 既存：ほかの設定は変わらない', d.presets.default.settings.transLiveInterval === 2000 && d.presets.default.settings.fontSize === 77);
check('2 既存：defaultsRev=3', d.defaultsRev === 3);

// 3. その後に利用者がオフにしたら，再読み込みしてもオフのまま
await p.evaluate(() => { const el = document.querySelector('[data-bind="transLive"]'); if (el.checked) el.click(); });
await p.waitForTimeout(600);
await open();
v = await live(); check('3 オフにした後の再読み込み：オフのまま', v.S === false && v.box === false, JSON.stringify(v));

check('ページエラーなし', errs.length === 0, errs.join(' / '));
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
await b.close(); process.exit(fails ? 1 : 0);
