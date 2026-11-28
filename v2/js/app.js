/*
 * jimakuChan v2 – 設定画面 & エンジンホスト
 *
 *  index.html が「認識・翻訳・フィルタ・タイマー」をすべて担当し，結果を
 *   - プレビュー iframe（overlay.html?preview=1）           postMessage
 *   - 表示ウィンドウ（overlay.html?popup=1，クロマキー用）  postMessage + BroadcastChannel
 *   - OBS ブラウザソース（overlay.html）                     obs-websocket → obs-browser emit_event
 *  へ同じメッセージで配る．
 */
(function () {
  'use strict';

  const { PresetStore, DEFAULTS, VERSION, clone, deepMerge, ui } = window.JimakuPresets;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const t = (k, ...a) => window.i18n.t(k, ...a);

  // ======================================================================
  // 状態
  // ======================================================================
  const store = new PresetStore();
  let S = store.get(store.currentId);          // 現在の設定（完全形）
  let uiState = ui.load();
  const engine = {
    recognizer: null, translator: new window.JimakuTranslator(), obs: new window.ObsClient(),
    filterRecog: null, filterTrans: [null, null, null], replaceRules: [],
    running: false,
    lastFinal: '', interim: '', welcome: false,   // welcome: 起動時のタイトル表示中（喋るまで消さない）
    speechTimer: null, transTimer: null, speechTimerStart: 0, transTimerStart: 0, barRAF: null,
    popup: null, bc: null,
    mic: window.JimakuMic ? new window.JimakuMic() : null, trackSupported: null, micOpenGen: 0,   // trackSupported: start(track) 対応可否（null=未判定）
    interimThrottle: [0, 0, 0, 0], interimTrail: [null, null, null, null], muted: false, loudTimer: null, lastLv: 0, loudSent: -1, loudAt: 0,
    shown: [0, 1, 2, 3].map(() => ({ text: '', interim: '' })),   // 各行の現在の表示内容（再送・OBS 同期用）
  };
  try { engine.bc = new BroadcastChannel('jimakuChan'); } catch (e) {}

  const FONTS = [
    'M PLUS Rounded 1c', 'M PLUS 1p', 'Zen Kaku Gothic New', 'Zen Maru Gothic', 'Noto Sans JP', 'Sawarabi Gothic',
    'Kosugi Maru', 'Mochiy Pop One', 'Hachi Maru Pop', 'Yusei Magic', 'Reggae One', 'RocknRoll One', 'Dela Gothic One', 'Kaisei Decol', 'Nico Moji',
    // ローカル同梱（font.css）
    'Mamelon', 'YasashisaB', 'HuiFont29', 'MkPOP', 'bananaslipplus', 'katyou', 'TanukiMagic', 'hakidame', 'umeboshi', 'Jiyucho', 'HitmoR', 'nishikiteki', 'Nikumaru', 'KTEGAKI', 'JKGL', 'OhisamaFont', 'nukamiso', 'genkai', 'CP',
  ];
  const FONT_LABEL = { Mamelon: 'マメロン', YasashisaB: 'やさしさB', HuiFont29: 'ふい字', MkPOP: '851マカポップ', bananaslipplus: 'バナナスリップplus', katyou: '花鳥風月', TanukiMagic: 'たぬき油性マジック', hakidame: '吐き溜', umeboshi: '梅干し', Jiyucho: 'じゆうちょう', HitmoR: 'Hitmo', nishikiteki: 'にしき的', Nikumaru: 'にくまる', KTEGAKI: 'kawaii手書き', JKGL: 'JK Gothic L', OhisamaFont: 'おひさま', nukamiso: 'ぬかみそ', genkai: '源界明朝', CP: 'チェックポイント', 'Nico Moji': 'ニコモジ' };
  // 言語一覧：[コード, 現地表記, 日本語名, 英語名]．UI 言語に応じて「日本語名 (現地表記)」／「English name (現地表記)」で表示する
  const LANG_NAMES = [
    ['ja', '日本語', '日本語', 'Japanese'], ['en', 'English', '英語', 'English'], ['ko', '한국어', '韓国語', 'Korean'],
    ['zh-CN', '中文(简体)', '中国語（簡体字）', 'Chinese (Simplified)'], ['zh-TW', '中文(繁體)', '中国語（繁体字・台湾）', 'Chinese (Traditional, Taiwan)'], ['zh-HK', '中文(香港)', '中国語（繁体字・香港）', 'Chinese (Traditional, Hong Kong)'],
    ['fr', 'Français', 'フランス語', 'French'], ['it', 'Italiano', 'イタリア語', 'Italian'], ['de', 'Deutsch', 'ドイツ語', 'German'], ['es', 'Español', 'スペイン語', 'Spanish'],
    ['pt', 'Português', 'ポルトガル語', 'Portuguese'], ['ru', 'Русский', 'ロシア語', 'Russian'], ['uk', 'Українська', 'ウクライナ語', 'Ukrainian'], ['pl', 'Polski', 'ポーランド語', 'Polish'],
    ['nl', 'Nederlands', 'オランダ語', 'Dutch'], ['sv', 'Svenska', 'スウェーデン語', 'Swedish'], ['tr', 'Türkçe', 'トルコ語', 'Turkish'], ['id', 'Bahasa Indonesia', 'インドネシア語', 'Indonesian'],
    ['vi', 'Tiếng Việt', 'ベトナム語', 'Vietnamese'], ['th', 'ไทย', 'タイ語', 'Thai'], ['ar', 'العربية', 'アラビア語', 'Arabic'], ['hi', 'हिन्दी', 'ヒンディー語', 'Hindi'],
    ['el', 'Ελληνικά', 'ギリシャ語', 'Greek'], ['so', 'Soomaali', 'ソマリ語', 'Somali'],
  ];
  const langLabel = (code, native, ja, en, extra = '') => {
    const name = (window.i18n && window.i18n.lang === 'en') ? en : ja;
    const ex = extra ? extra.replace(/^\(|\)$/g, '') : '';           // '(US)' → 'US'
    if (name === native) return ex ? name + ' (' + ex + ')' : name;    // 例: English (US)
    return name + ' (' + native + (ex ? ', ' + ex : '') + ')';         // 例: 英語 (English, US)
  };
  const TRANS_LANGS = () => [['none', '— なし / none —']].concat(LANG_NAMES.map(([c, n, ja, en]) => [c, langLabel(c, n, ja, en)]));
  // 認識言語（Web Speech API のロケール）：[コード, LANG_NAMES のキー, 補足]
  const RECOG_LANGS = [['ja', 'ja'], ['en-US', 'en', '(US)'], ['en-GB', 'en', '(UK)'], ['ko', 'ko'], ['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['zh-HK', 'zh-HK'],
    ['fr-FR', 'fr'], ['it-IT', 'it'], ['de-DE', 'de'],
    ['es-ES', 'es', '(ES)'], ['es-MX', 'es', '(MX)'], ['es-US', 'es', '(US)'], ['es-AR', 'es', '(AR)'], ['es-CO', 'es', '(CO)'],
    ['pt-BR', 'pt', '(BR)'], ['pt-PT', 'pt', '(PT)'], ['ru-RU', 'ru'], ['uk-UA', 'uk'], ['pl-PL', 'pl'],
    ['nl-NL', 'nl'], ['sv-SE', 'sv'], ['tr-TR', 'tr'], ['id-ID', 'id'], ['vi-VN', 'vi'], ['th-TH', 'th'], ['ar-SA', 'ar'], ['el-GR', 'el'], ['hi-IN', 'hi']];
  const recogLangOptions = () => RECOG_LANGS.map(([code, key, extra]) => { const l = LANG_NAMES.find(x => x[0] === key); return [code, langLabel(code, l[1], l[2], l[3], extra || '')]; });

  // ======================================================================
  // ユーティリティ
  // ======================================================================
  const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  function setPath(obj, path, val) {
    const ks = path.split('.'); let o = obj;
    for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null) o[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = val;
  }
  let toastTimer = null;
  function toast(msg, kind = '') {
    const el = $('#toast'); el.textContent = msg; el.className = 'toast show ' + kind;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }
  const debounce = (fn, ms) => { let id; return (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); }; };
  function b64url(obj) { return btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function baseUrl() { return location.href.replace(/[#?].*$/, '').replace(/index\.html$/, ''); }
  function overlayUrl(withCfg = true) {
    const u = baseUrl() + 'overlay.html';
    return withCfg ? u + '?cfg=' + b64url(displayConfig()) : u;
  }
  /** OBS ブラウザソース用の設定（自己署名 https や file:// でも読めるように） */
  function overlaySourceSpec() {
    const cfg = '?cfg=' + b64url(displayConfig());
    if (location.protocol === 'file:') {
      // OBS には file:// を「ローカルファイル」として渡す（クエリは付けられないので設定は接続後に配信）
      const path = decodeURIComponent(location.pathname).replace(/index\.html$/, '') + 'overlay.html';
      return { local: true, localFile: path, url: 'file://' + path, note: 'file' };
    }
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.protocol === 'https:') {
      // 自己署名 https は OBS(CEF) が拒否するので http ポート（run_server.py が 4444 で併設）を使う
      const base = location.pathname.replace(/[^/]*$/, '');
      return { local: false, url: 'http://' + location.hostname + ':4444' + base + 'overlay.html' + cfg, note: 'localhost-http' };
    }
    return { local: false, url: overlayUrl(true), note: 'web' };
  }

  // ======================================================================
  // 表示設定（overlay に送る部分）
  // ======================================================================
  function displayConfig() {
    return {
      bgcolor: S.bgcolor, bgTransparent: S.bgTransparent, textAlign: S.textAlign, vAlign: S.vAlign, whiteSpace: S.whiteSpace,
      theme: S.theme, anim: S.anim, boxColor: S.boxColor, boxRadius: S.boxRadius, strokeMode: S.strokeMode || 'round',
      lines: S.lines, lineSpacing: S.lineSpacing, interimLeft: S.interimLeft, interimRight: S.interimRight, interimOpacity: S.interimOpacity,
      loudReact: !!S.loudReact, loudStrength: S.loudStrength || 'mid',
      ts: Date.now(),   // 新旧判定用（overlay は URL の cfg と保存済み設定のうち新しい方を使う）
    };
  }

  // ---- 配信（sink） -----------------------------------------------------
  function sendLocal(msg) {
    const f = $('#previewFrame');
    try { f.contentWindow && f.contentWindow.postMessage({ jimakuChan: msg }, '*'); } catch (e) {}
    try { engine.popup && !engine.popup.closed && engine.popup.postMessage({ jimakuChan: msg }, '*'); } catch (e) {}
    try { engine.bc && engine.bc.postMessage(msg); } catch (e) {}
  }
  function sendObs(msg) {
    if (!engine.obs.connected) return;
    // obs-websocket の emit_event は libobs の obs_data を経由し，数値・文字列だけの配列（slots / lineSpacing 等）を空配列に落とす．
    // そのため overlay 側で優先的に読む JSON 文字列を同梱する（旧 overlay は json を無視して従来通り動く）
    engine.obs.emitBrowserEvent('jimakuChan', Object.assign({}, msg, { json: JSON.stringify(msg) }));
  }
  // OBS 接続中は表示設定を定期的に送り直す（ブラウザソースの再読み込み・キャッシュ後も最新設定に追従させる）
  function startObsHeartbeat() {
    stopObsHeartbeat();
    engine.obsHeartbeat = setInterval(() => { if (engine.obs.connected) { sendObs({ type: 'config', config: displayConfig() }); resendState(sendObs, true); } }, 10000);
  }
  function stopObsHeartbeat() { clearInterval(engine.obsHeartbeat); engine.obsHeartbeat = null; }
  function broadcast(msg) { sendLocal(msg); sendObs(msg); }
  const pushConfig = debounce(() => {
    const cfg = displayConfig();
    broadcast({ type: 'config', config: cfg });
    try { localStorage.setItem('jimakuChan_v2_overlayConfig', JSON.stringify(cfg)); } catch (e) {}
    $('#overlayUrl').value = overlayUrl(true);
  }, 120);

  // ---- 行の表示 ---------------------------------------------------------
  function showLine(slot, text, interim = '', animate = false, replace = false) {
    const msg = { type: 'text', slot, text, interim, animate, replace };   // replace: 再送・タイトル用の目印（表示側では通常の置き換えと同じ）
    engine.shown[slot] = { text, interim };
    sendLocal(msg);
    // OBS: 途中結果は間引く（ただし最後の状態は必ず届くよう，間引いた分は少し後に送り直す）．
    // 間引きは行ごと：逐次翻訳では翻訳行にも途中結果が流れるので，別の行の送り直しを打ち消さないようにする
    const now = Date.now();
    clearTimeout(engine.interimTrail[slot]); engine.interimTrail[slot] = null;
    if (interim && now - engine.interimThrottle[slot] < 120) {
      engine.interimTrail[slot] = setTimeout(() => { engine.interimTrail[slot] = null; const cur = engine.shown[slot]; engine.interimThrottle[slot] = Date.now(); sendObs({ type: 'text', slot, text: cur.text, interim: cur.interim, animate: false, replace: true }); }, 130);
      return;
    }
    engine.interimThrottle[slot] = now;
    sendObs(msg);
    // テキストソース（任意）
    const name = S.obs.textSources && S.obs.textSources[slot];
    if (name && engine.obs.connected && !interim) engine.obs.setText(name, text).catch(() => {});
  }
  // 起動時のタイトル表示（v1 と同じく，喋るまで出しっぱなし）
  function welcomeLines() { return ['[' + t('appName') + ' v2 (Ver:' + VERSION + ')]', '[' + t('devs') + ']']; }
  function showWelcome() {
    engine.welcome = true;
    const w = welcomeLines();
    showLine(0, w[0], '', true, true); showLine(1, w[1], '', true, true);
  }
  function endWelcome() {
    if (!engine.welcome) return;
    engine.welcome = false;
    clearLines([0, 1, 2, 3], false);   // タイトルを全行から消す
  }
  /** 新しく現れた表示先（プレビュー再読込・表示ウィンドウ・OBS 接続）へ現在の表示内容を送り直す．
   *  all=true なら空の行も送る（OBS 定期同期：取りこぼした消去・確定を修復する．表示側は内容が同じなら再描画しない） */
  function resendState(send, all = false) {
    engine.shown.forEach((c, slot) => { if (all || c.text || c.interim) send({ type: 'text', slot, text: c.text, interim: c.interim, animate: false, replace: true }); });
  }
  function clearLines(slots, soft = true) {
    slots.forEach(i => { engine.shown[i] = { text: '', interim: '' }; });
    broadcast({ type: 'clear', slots, soft });
    if (engine.obs.connected) slots.forEach(i => { const n = S.obs.textSources && S.obs.textSources[i]; if (n) engine.obs.setText(n, '').catch(() => {}); });
  }

  // ======================================================================
  // タイマー（消去）
  // ======================================================================
  function startSpeechTimer() {
    stopSpeechTimer();
    if (!(S.timer > 0)) return;
    engine.speechTimerStart = Date.now();
    engine.speechTimer = setTimeout(() => { engine.speechTimer = null; clearLines([0]); engine.lastFinal = ''; }, S.timer);
    tickBars();
  }
  function stopSpeechTimer() { clearTimeout(engine.speechTimer); engine.speechTimer = null; setBar('#barSpeech', '#barSpeechT', 0, ''); }
  function startTransTimer() {
    clearTimeout(engine.transTimer);
    if (!(S.timer > 0)) return;
    engine.transTimerStart = Date.now();
    engine.transTimer = setTimeout(() => { engine.transTimer = null; clearLines([1, 2, 3]); }, S.timer);
    tickBars();
  }
  function stopTransTimer() { clearTimeout(engine.transTimer); engine.transTimer = null; setBar('#barTrans', '#barTransT', 0, ''); }
  function setBar(bar, txt, pct, label) { $(bar).style.width = pct + '%'; $(txt).textContent = label; }
  function tickBars() {
    cancelAnimationFrame(engine.barRAF);
    const step = () => {
      let alive = false;
      if (engine.speechTimer) { const r = Math.max(0, S.timer - (Date.now() - engine.speechTimerStart)); setBar('#barSpeech', '#barSpeechT', r / S.timer * 100, (r / 1000).toFixed(1) + 's'); alive = true; } else setBar('#barSpeech', '#barSpeechT', 0, '');
      if (engine.transTimer) { const r = Math.max(0, S.timer - (Date.now() - engine.transTimerStart)); setBar('#barTrans', '#barTransT', r / S.timer * 100, (r / 1000).toFixed(1) + 's'); alive = true; } else setBar('#barTrans', '#barTransT', 0, '');
      if (alive) engine.barRAF = requestAnimationFrame(step);
    };
    engine.barRAF = requestAnimationFrame(step);
  }

  // ======================================================================
  // フィルタ・置換
  // ======================================================================
  const lines = s => String(s || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  let filtersReady = Promise.resolve();
  function rebuildFilters() { filtersReady = _rebuildFilters().catch(e => console.warn('[filter]', e)); return filtersReady; }
  async function _rebuildFilters() {
    const on = S.filterOn;
    const extraBad = lines(S.extraBad), extraGood = lines(S.extraGood);
    if (!on) { engine.filterRecog = null; engine.filterTrans = [null, null, null]; $('#filterInfo').textContent = ''; return; }
    const F = window.JimakuFilter;
    const [fr, ...ft] = await Promise.all([F.createFilter(S.recog, extraBad, extraGood), ...S.trans.map(l => (l && l !== 'none') ? F.createFilter(l, extraBad, extraGood) : Promise.resolve(null))]);
    engine.filterRecog = fr; engine.filterTrans = ft;
    const n = (fr ? fr.bad.length : 0);
    $('#filterInfo').textContent = t('filterLoaded', n);
    updateFilterTest();
  }
  function updateFilterTest() {
    const v = $('#filterTestIn').value;
    const out = $('#filterTestOut');
    if (!v) { out.textContent = ''; return; }
    let r = applyReplace(v);
    // 認識言語＋翻訳言語のリストをすべて通した結果を表示
    [engine.filterRecog, ...engine.filterTrans].forEach(f => { if (f) r = f.apply(r); });
    out.textContent = '→ ' + r;
  }
  function rebuildReplace() {
    engine.replaceRules = lines(S.wordReplace).map(l => {
      const m = l.split(/→|->|=>/);
      if (m.length < 2 || !m[0].trim()) return null;
      const from = m[0].trim(), to = m.slice(1).join('→').trim();
      return { re: new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), to };
    }).filter(Boolean);
  }
  function applyReplace(text) { let r = text; for (const x of engine.replaceRules) r = r.replace(x.re, x.to); return r; }
  // 認識結果の整形：日本語・中国語などで形態素ごとに入る半角スペースを除去（韓国語は分かち書きなので対象外）
  const CJK = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}ー、。，．！？「」（）・〜]';
  const RE_CJK_SPACE = new RegExp('(?<=' + CJK + ')[ \\u3000]+(?=' + CJK + '|[A-Za-z0-9])|(?<=[A-Za-z0-9])[ \\u3000]+(?=' + CJK + ')', 'gu');
  const RE_CJK_SPACE_EDGE = new RegExp('(?<=' + CJK + ')[ \\u3000]+(?=[!?,.、。，．！？])|(?<=[、。，．！？（「])[ \\u3000]+', 'gu');
  function tidy(text) {
    let r = String(text || '');
    if (/^(ja|zh|th)/i.test(S.recog)) r = r.replace(RE_CJK_SPACE, '').replace(RE_CJK_SPACE_EDGE, '');
    return r.replace(/\s{2,}/g, ' ').trim();
  }
  const filt = (f, s) => (f ? f.apply(s) : s);

  // ======================================================================
  // エンジン（認識 → 表示 → 翻訳）
  // ======================================================================
  let utteranceSeq = 0;
  function clearNoResultUI() {
    const b = $('#btnNoResultHelp');
    if (b.hidden) return;
    b.hidden = true;
    if ($('#engineStatus').textContent === t('msgNoResult')) $('#engineStatus').textContent = '';
  }
  function buildRecognizer() {
    if (engine.recognizer) { engine.recognizer.stop(); }
    const R = new window.JimakuRecognizer({
      lang: S.recog, processLocally: S.recogModel === 'local', shortPause: Number(S.shortPause) || 0, mode: S.recogMode || 'restart',
      // start(track) を使わないとき（未対応／「マイク選択を使わない」）は track を渡さない
      audioTrack: !noTrack() && engine.mic ? engine.mic.outTrack : null,
      fallbackTrack: !noTrack() && engine.mic ? engine.mic.rawFallback : null,
      noStallFallback: isTab(),
      phrases: S.recogModel === 'local' ? lines(S.wordBoost).map(p => ({ phrase: p, boost: Number(S.wordBoostStrength) || 5 })) : [],
    });
    R.addEventListener('state', e => setMicPill(e.detail));
    R.addEventListener('error', e => {
      const code = e.detail.error;
      if (e.detail.fatal) {
        const msg = code === 'unsupported' ? t('msgUnsupported')
          : (code === 'language-not-supported' || code === 'phrases-not-supported') ? t('msgLangUnsupported')
          : t('msgMicDenied');
        toast(msg, 'err'); setRunning(false);
        $('#engineStatus').textContent = msg;     // トーストは消えるので状態欄にも残す
      } else $('#engineStatus').textContent = e.detail.message || '';
    });
    R.addEventListener('fallback', () => { toast(t('msgFallbackCloud'), 'err'); S.recogModel = 'cloud'; syncSeg('recogModel'); saveSettings(); });
    R.addEventListener('recovered', e => { $('#engineStatus').textContent = t('msgRecovered', e.detail.count); });   // 再起動せずに済んだことを残す
    R.addEventListener('trackunsupported', e => {
      if (isTab()) {
        // タブの音声は start(track) でしか認識に渡せない：既定マイクに切り替えず止める
        if (!(e.detail && e.detail.reason === 'stalled')) engine.trackSupported = false;
        stopWithMessage(t('msgTabUnsupported')); renderMicSelect(); updateMicUI(); return;
      }
      if (e.detail && e.detail.reason === 'stalled') {
        // 例外は出ないのに track では認識が始まらない環境（Issue #14）：「マイク選択を使わない」に切り替えて保存．
        // 次回からは最初から start() で動く．元に戻すときは利用者がマイクを選び直す
        uiState.micDeviceId = MIC_DIRECT; ui.save({ micDeviceId: MIC_DIRECT });
        toast(t('msgTrackStalled'), 'err');
      } else engine.trackSupported = false;   // start(track) 未対応の Chrome：選択を無効にする
      // メーターも実際に聞かれる既定マイクに合わせる
      renderMicSelect(); updateMicUI(); updateMicProcUI();
      if (engine.mic && engine.running) engine.mic.open(null).catch(() => {});
    });
    R.addEventListener('trackrejected', () => {
      // 処理後の音を start(track) が受け付けない：生の音で続ける（以後、音量調整は使わない）
      if (engine.mic) engine.mic.procBlocked = true;
      updateMicProcUI();
    });
    R.addEventListener('noresult', () => { toast(t('msgNoResult'), 'err'); $('#engineStatus').textContent = t('msgNoResult'); $('#btnNoResultHelp').hidden = false; });
    R.addEventListener('interim', e => { clearNoResultUI(); if (!engine.muted) onInterim(e.detail.text); });
    R.addEventListener('final', e => { clearNoResultUI(); if (!engine.muted) onFinal(e.detail.text); });
    engine.recognizer = R;
    return R;
  }
  function onInterim(text) {
    const replaced = applyReplace(tidy(text));
    const shown = filt(engine.filterRecog, replaced);
    engine.interim = shown;
    if (!shown) return;
    endWelcome();
    if (engine.speechTimer) stopSpeechTimer();      // 話している間は消さない
    showLine(0, '', shown, false);                    // 途中結果だけを表示（前の文は消す）
    liveQueue(replaced);                              // 逐次翻訳（オンのときだけ）
  }

  // ---- 逐次翻訳：話している途中の文も訳して，翻訳行を「途中結果」として書き換えていく ----
  // 認識の途中結果は 1 秒に何度も来るので，翻訳は同時に 1 本だけ走らせ，待っている間に来た分は最新の 1 つだけ残す（古い途中結果は訳さない）．
  // 確定したら onFinal が今までどおり全文を訳し直して置き換える．確定・停止・ミュートの時点で走っていた途中の訳は捨てる（gen で判定）
  // 翻訳行の書き換えが速すぎると読めないので，更新間隔（S.transLiveInterval，既定 1 秒）より短い間隔では訳さない．
  // 複数言語は 1 回分をまとめて訳し，同じ瞬間にそろって書き換える（言語ごとに表示の仕方が変わらないように）．
  // 重さの抑え方：(1) 開始間隔は更新間隔以上（下限 250ms）(2) 前の翻訳にかかった時間と同じだけ休んでから次を始める
  // （3 言語同時や遅い PC では自動で間隔が広がり，翻訳に使う時間は多くても全体の半分．休みの上限は 2 秒）
  // GAS（回数制限あり）：既定オフ（S.transLiveGas）．注意の確認を経てオンにした人だけ．回数を抑えるため開始間隔は 2 秒以上，失敗したら 30 秒休む
  const LIVE_MIN_INTERVAL = 250, LIVE_MAX_REST = 2000, LIVE_GAS_MIN_INTERVAL = 2000, LIVE_GAS_FAIL_REST = 30000;
  const liveVia = () => engine.translator.liveVia;
  const liveInterval = () => Math.max(liveVia() === 'gas' ? LIVE_GAS_MIN_INTERVAL : LIVE_MIN_INTERVAL, Number(S.transLiveInterval) || 0);
  const live = { busy: false, pending: null, sent: '', gen: 0, lastAt: 0, nextAt: 0, timer: null, holdUntil: 0, held: null, holdTimer: null, raw: {} };
  // 読みやすさの工夫（2026-11-28）
  // (a) 確定訳の最低表示時間：確定訳が出てからしばらく（訳の長さに応じて 1〜3 秒）は，次の文の途中の訳で上書きしない．
  //     その間に届いた途中の訳は最新の 1 つだけ取っておき，時間が来たら出す．次の確定訳は待たずに出す
  // (b) 途中の訳の末尾を出さない：書き換わるのはほとんど訳の末尾なので，最後の 2 語（日本語・中国語などは 4 文字）を隠して，見えている部分を安定させる
  const LIVE_HOLD_MIN = 1000, LIVE_HOLD_MAX = 3000, LIVE_HOLD_PER_UNIT = 60, LIVE_MASK_WORDS = 2, LIVE_MASK_CHARS = 4;
  function liveHoldMs(text) {
    let u = 0; for (const ch of String(text || '')) u += ch.codePointAt(0) > 0x2e7f ? 2 : 1;   // 全角は 2 と数える
    return Math.max(LIVE_HOLD_MIN, Math.min(LIVE_HOLD_MAX, u * LIVE_HOLD_PER_UNIT));
  }
  function liveMask(text, lang) {
    if (/^(ja|zh|th|lo|km|my)/i.test(lang || '')) return Array.from(text).slice(0, -LIVE_MASK_CHARS).join('');   // 空白で区切らない言語
    return text.trim().split(/\s+/).slice(0, -LIVE_MASK_WORDS).join(' ');
  }
  function liveShow(results) {
    let any = false;
    results.forEach(r => {
      if (!r.ok || !r.text || S.trans[r.slot] !== r.lang) return;
      const full = filt(engine.filterTrans[r.slot], r.text);
      const part = r.via === 'same' ? full : liveMask(full, r.lang);
      if (!part) return;                              // 隠したら何も残らない：行は今のまま
      live.raw[r.slot + 1] = full;                    // 確定訳が出せなかったときに使う（隠していない全文）
      showLine(r.slot + 1, '', part, false); any = true;
    });
    if (any && engine.transTimer) stopTransTimer();   // 話している間は翻訳も消さない
  }
  const liveOn = () => { const v = liveVia(); return (v === 'chrome' ? !!S.transLive : v === 'gas' ? !!S.transLiveGas : false) && S.trans.some(x => x && x !== 'none'); };
  function liveQueue(text) {
    if (!text || !liveOn() || text === live.sent) return;
    live.pending = text;
    livePump();
  }
  async function livePump() {
    if (live.busy || live.pending == null) return;
    const wait = Math.max(live.lastAt + liveInterval(), live.nextAt) - Date.now();
    if (wait > 0) { if (!live.timer) live.timer = setTimeout(() => { live.timer = null; livePump(); }, wait); return; }
    const text = live.pending, gen = live.gen;
    live.pending = null; live.sent = text; live.busy = true; live.lastAt = Date.now();
    let results = [];
    try { results = await engine.translator.translateLive(text, S.recog, S.trans.slice(), !!S.transLiveGas); } catch (e) { /* 途中の訳は失敗しても何もしない */ }
    live.busy = false;
    live.nextAt = Date.now() + Math.min(LIVE_MAX_REST, Date.now() - live.lastAt);
    if (results.some(r => r.via === 'gas')) {
      updateTransCount();                                                             // GAS は途中の訳も回数に数える
      if (results.some(r => !r.ok)) live.nextAt = Date.now() + LIVE_GAS_FAIL_REST;    // 上限・通信エラー：しばらく途中の訳を休む（確定後の翻訳は続ける）
    }
    if (gen === live.gen && engine.running && !engine.muted && liveOn()) {
      const wait = live.holdUntil - Date.now();
      if (wait > 0) {
        // 前の文の確定訳を読む時間：最新の途中の訳だけ取っておき，時間が来たら出す（liveReset で捨てられる）
        live.held = results;
        if (!live.holdTimer) live.holdTimer = setTimeout(() => {
          live.holdTimer = null; const h = live.held; live.held = null;
          if (h && engine.running && !engine.muted && liveOn()) liveShow(h);
        }, wait);
      } else liveShow(results);
    }
    livePump();
  }
  /** 途中の訳を打ち切る（確定・停止・ミュート・設定変更）．clear=true なら翻訳行に残っている途中の訳も消す */
  function liveReset(clear) {
    live.gen++; live.pending = null; live.sent = '';
    clearTimeout(live.timer); live.timer = null;
    live.held = null; clearTimeout(live.holdTimer); live.holdTimer = null;
    if (clear) live.raw = {};
    if (clear) { const s = [1, 2, 3].filter(i => engine.shown[i].interim); if (s.length) clearLines(s, false); }
  }
  /** 確定後の翻訳が出せなかった行：途中の訳が残っていればそれを確定扱いにする（印が付いたまま残り続けないように） */
  function liveSettle(slots) {
    let any = false;
    slots.forEach(i => { const c = engine.shown[i]; if (c.interim) { showLine(i, live.raw[i] || c.interim, '', false); any = true; } });
    return any;
  }

  async function onFinal(text) {
    const replaced = applyReplace(tidy(text));
    const shown = filt(engine.filterRecog, replaced);
    endWelcome();
    liveReset(false);
    const liveGenAtFinal = live.gen;
    engine.lastFinal = shown; engine.interim = '';
    showLine(0, shown, '', true);
    startSpeechTimer();
    if (S.bouyomi && window.BouyomiChanClient) { try { new BouyomiChanClient().talk(shown); } catch (e) {} }
    // 翻訳
    const targets = S.trans.slice();
    if (!targets.some(x => x && x !== 'none')) { liveReset(true); return; }
    const seq = ++utteranceSeq;
    setPill('#pillTrans', 'busy', t('pillTransBusy'));
    const results = await engine.translator.translateAll(replaced, S.recog, targets);
    if (seq !== utteranceSeq || engine.muted) return;   // 新しい発話が来ていたら（ミュートされたら）古い結果は捨てる
    let any = false;
    results.forEach(r => {
      const slot = r.slot + 1;
      if (r.ok) { showLine(slot, filt(engine.filterTrans[r.slot], r.text), '', true); any = true; }
      else if (live.gen === liveGenAtFinal && liveSettle([slot])) any = true;   // 逐次翻訳：次の発話がまだ始まっていなければ途中の訳を残す
    });
    if (any) startTransTimer();
    if (any) live.holdUntil = Date.now() + Math.max(...[1, 2, 3].map(i => liveHoldMs(engine.shown[i].text)));   // 逐次翻訳：この確定訳を読む時間を確保する
    const bad = results.filter(r => !r.ok);
    setPill('#pillTrans', bad.length ? 'err' : 'on', bad.length ? (bad[0].error || 'error') : (results[0].via === 'chrome' ? 'Chrome' : results[0].via === 'gas' ? 'GAS' : t('pillTransIdle')));
    updateTransCount();
  }
  function updateTransCount() {
    const tr = engine.translator;
    const n = tr.gasTotal != null && S.translationMethod === 'gas' ? tr.gasTotal : tr.count;
    $('#transCountLabel').textContent = n ? t('transCount', n) : '';
  }

  function setRunning(on, keepTab) {
    engine.running = on;
    $('#btnStart').hidden = on; $('#btnStop').hidden = !on;
    if (!on) { if (engine.mic) engine.mic.close(keepTab); setMicPill({ running: false, listening: false }); stopSpeechTimer(); clearTimeout(engine.transTimer); engine.transTimer = null; liveReset(true); }
    syncLoudTimer();
  }
  async function startEngine() {
    if (engine.running) return;
    setRunning(true);
    engine.lastFinal = ''; engine.interim = '';
    if (!engine.welcome) clearLines([0, 1, 2, 3], false);
    // マイクを先に取り，その track で認識を始める（許可ダイアログが二重に出ない）
    const gen = ++engine.micOpenGen;
    if (isTab() && (!engine.mic || !engine.mic.supported || !engine.mic.tabSupported)) { stopWithMessage(t('msgTabUnsupported')); return; }
    if (engine.mic && engine.mic.supported) {
      engine.mic.configure(micOpts());
      try { await engine.mic.open(noTrack() ? null : (uiState.micDeviceId || null)); }
      catch (e) {
        if (gen !== engine.micOpenGen || !engine.running) return;
        if (isTab()) {
          // タブの音声：取れなければ既定マイクで代わりに認識せず止める（別の音が字幕になるのを防ぐ）
          const n = e && e.name;
          stopWithMessage(t(n === 'InvalidStateError' ? 'msgTabClick' : n === 'NoAudioError' ? 'msgTabNoAudio' : n === 'NotSupportedError' ? 'msgTabUnsupported' : 'msgTabCancel'), n !== 'InvalidStateError');
          return;
        }
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
          const msg = t('msgMicDenied'); toast(msg, 'err'); setRunning(false); $('#engineStatus').textContent = msg; return;
        }
        console.warn('[mic] open 失敗．既定マイクで認識します', e);    // 取れなくても認識は既定マイクで続ける
      }
      if (gen !== engine.micOpenGen || !engine.running) { engine.mic.close(); return; }
      if (!noTrack() && engine.mic.stream) {
        // 2 つ目の入力（任意）と音声処理の準備ができるまで少し待つ（起動直後に認識を作り直さないため）
        if (uiState.mic2DeviceId) await Promise.race([engine.mic.setSecond(uiState.mic2DeviceId), new Promise(r => setTimeout(r, 1500))]);
        if (engine.mic.needsProcessing) await engine.mic.whenReady(500);
        if (gen !== engine.micOpenGen || !engine.running) { engine.mic.close(); return; }
      }
      updateMicProcUI();
    }
    const R = buildRecognizer();
    // 伏字リストの読込を待ってから開始（最大 4 秒）
    await Promise.race([filtersReady, new Promise(r => setTimeout(r, 4000))]);
    await R.start();
    if (engine.muted && noTrack()) R.stop();     // track を使わないとき：ミュート中は認識そのものを止める
    if (R.running || engine.muted) { toast(t('msgStarted'), 'ok'); $('#engineStatus').textContent = ''; }
    else setRunning(false);
  }
  function stopEngine(silent, keepTab) {
    engine.micOpenGen++;
    if (engine.recognizer) engine.recognizer.stop();
    setRunning(false, keepTab);
    if (!silent) toast(t('msgStopped'));
  }
  /** 止めて理由を状態欄にも残す（トーストは消えるため） */
  function stopWithMessage(msg, isErr = true) {
    stopEngine(true);
    toast(msg, isErr ? 'err' : undefined);
    $('#engineStatus').textContent = msg;
  }
  // 設定変更での作り直し：タブの共有は続けたまま（タブを選び直させない）
  const restartEngine = debounce(() => { if (engine.running) { stopEngine(true, true); startEngine(); } }, 400);

  // ======================================================================
  // マイク選択 & 入力レベルメーター
  // ======================================================================
  const METER_MIN = -60, SILENT_DB = -55, SILENT_MS = 5000;
  const meter = { lastLoud: 0, lastFrame: 0 };
  function micLabel(d, i) { return d.label || t('micDevice', i + 1); }
  // プルダウンの「マイク選択を使わない」：start(track) を使わず start()（Chrome の既定マイク）で認識する．
  // start(track) で認識が始まらない環境（Issue #14）向け．自動で切り替わることもある（localStorage に保存）
  const MIC_DIRECT = 'direct';
  function noTrack() { return engine.trackSupported === false || uiState.micDeviceId === MIC_DIRECT; }
  // プルダウンの「Chrome のタブの音声」：開始時に Chrome の共有画面でタブを選ぶ（getDisplayMedia）．start(track) が必須
  const MIC_TAB = 'tab';
  function isTab() { return uiState.micDeviceId === MIC_TAB; }
  function renderMicSelect() {
    const sel = $('#micSelect'); if (!sel || !engine.mic) return;
    const want = uiState.micDeviceId || '';
    const devs = engine.mic.devices;
    const tabOk = engine.mic.tabSupported && engine.trackSupported !== false;
    sel.innerHTML = '<option value="">' + t('micDefault') + '</option>' + devs.map((d, i) => `<option value="${d.deviceId}">${micLabel(d, i).replace(/</g, '&lt;')}</option>`).join('')
      + (tabOk ? '<option value="' + MIC_TAB + '">' + t('micTab') + '</option>' : '')
      + '<option value="' + MIC_DIRECT + '">' + t('micDirect') + '</option>';
    sel.value = want === MIC_DIRECT || (want === MIC_TAB && tabOk) || devs.some(d => d.deviceId === want) ? want : '';
    const sel2 = $('#mic2Select'); if (!sel2) return;
    const want2 = uiState.mic2DeviceId || '';
    sel2.innerHTML = '<option value="">' + t('mic2None') + '</option>' + devs.map((d, i) => `<option value="${d.deviceId}">${micLabel(d, i).replace(/</g, '&lt;')}</option>`).join('');
    sel2.value = devs.some(d => d.deviceId === want2) ? want2 : '';
  }
  function updateMicUI() {
    const old = engine.trackSupported === false;
    $('#micSelect').disabled = old || !engine.mic || !engine.mic.supported;
    const direct = !old && uiState.micDeviceId === MIC_DIRECT, tab = !old && isTab();
    $('#micOld').hidden = !old && !direct && !tab;
    $('#micOld').dataset.i18n = direct ? 'micDirectNote' : tab ? 'micTabNote' : 'micOld';   // 言語切替でも正しい文に戻るよう data-i18n ごと替える
    $('#micOld').textContent = t($('#micOld').dataset.i18n);
    if (old) $('#micSelect').value = '';
  }
  function onMicLevel(e) {
    const { db, smooth, peak } = e.detail, now = performance.now();
    const pct = v => Math.max(0, Math.min(100, (v - METER_MIN) / -METER_MIN * 100));
    $('#micFill').style.clipPath = `inset(0 ${100 - pct(smooth)}% 0 0)`;
    const pk = $('#micPeak'); pk.style.left = pct(peak) + '%'; pk.style.opacity = peak > METER_MIN + 1 ? 1 : 0;
    $('#micMeter').classList.toggle('hot', smooth > -6);
    $('#micMeter').setAttribute('aria-valuenow', Math.round(smooth));
    $('#micVal').textContent = db <= -99 && !engine.mic.stream ? '' : (smooth <= -99 ? '-∞' : Math.round(smooth) + ' dB');
    $('#micBox').classList.toggle('idle', !engine.mic.stream);
    // 認識中に 5 秒以上ほぼ無音なら案内（画面が隠れていて計測が止まっていた間は数えない）
    if (now - meter.lastFrame > 1000 || db >= SILENT_DB || !engine.mic.stream) meter.lastLoud = now;
    meter.lastFrame = now;
    $('#micWarn').hidden = !(engine.running && engine.mic.stream && !engine.muted && !(engine.mic.gateOn && engine.mic.gateReady) && now - meter.lastLoud > SILENT_MS);
  }

  // ---- 入力の調整（音量・ノイズゲート・2 つ目の入力）・ミュート ----
  const micOpts = () => ({ gainDb: uiState.micGain || 0, gateOn: !!uiState.micGateOn, gateDb: uiState.micGateDb == null ? -50 : uiState.micGateDb, mix2Vol: (uiState.mic2Vol == null ? 100 : uiState.mic2Vol) / 100, muted: engine.muted });
  function renderMicAdv() {
    const o = micOpts();
    $('#micGain').value = o.gainDb; $('#micGainVal').textContent = (o.gainDb > 0 ? '+' : '') + o.gainDb + ' dB';
    $('#micGateOn').checked = o.gateOn; $('#micGate').value = o.gateDb; $('#micGateVal').textContent = o.gateDb + ' dB';
    $('#mic2Vol').value = Math.round(o.mix2Vol * 100); $('#mic2Val').textContent = Math.round(o.mix2Vol * 100) + ' %';
    $('#micGate').disabled = !o.gateOn;
  }
  /** 音声処理まわりの案内・無効表示（旧 Chrome／処理後 track の拒否／AudioContext が未開始） */
  function updateMicProcUI() {
    const mic = engine.mic; if (!mic) return;
    const blocked = noTrack() || mic.procBlocked;
    ['#micGain', '#micGateOn', '#micGate', '#mic2Select', '#mic2Vol'].forEach(sel => { $(sel).disabled = blocked || !mic.supported; });
    if (!blocked) { $('#micGate').disabled = !uiState.micGateOn; if (!mic.gateSupported) $('#micGateOn').disabled = $('#micGate').disabled = true; }
    const note = $('#micProcNote');
    let msg = '';
    if (engine.trackSupported === false) msg = t('micProcOld');
    else if (noTrack()) msg = t('micProcDirect');
    else if (mic.procBlocked) msg = t('micProcRejected');
    else if (engine.running && mic.stream && mic.needsProcessing && mic.ctxState !== 'running') msg = t('micProcWait');
    note.textContent = msg; note.hidden = !msg;
  }
  /** outTrack（処理後 or 生）が変わったら，認識中なら新しい track で認識を作り直す */
  function syncAudioTrack() {
    const R = engine.recognizer, mic = engine.mic;
    if (R && mic && engine.running && !noTrack() && mic.stream) {
      const tr = mic.outTrack;
      if (tr && tr !== R.audioTrack) { R.fallbackTrack = mic.rawFallback; R.configure({ audioTrack: tr }); }
    }
    updateMicProcUI();
  }
  function updateMuteUI() {
    $('#btnMute').textContent = engine.muted ? t('btnUnmute') : t('btnMute');
    $('#micMuted').hidden = !engine.muted;
    $('#micBox').classList.toggle('muted', engine.muted);
  }
  function setMuted(on) {
    on = !!on;
    if (engine.muted === on) return;
    engine.muted = on;
    if (engine.mic) engine.mic.configure({ muted: on });
    if (on) { engine.interim = ''; engine.lastFinal = ''; liveReset(false); stopSpeechTimer(); clearTimeout(engine.transTimer); engine.transTimer = null; clearLines([0, 1, 2, 3], false); }
    // start(track) 未対応の Chrome：認識そのものを止める／再開する
    if (engine.running && noTrack() && engine.recognizer) { if (on) engine.recognizer.stop(); else engine.recognizer.start(); }
    updateMuteUI();
    toast(t(on ? 'msgMuted' : 'msgUnmuted'), on ? undefined : 'ok');
  }

  // ---- 声の大きさ（見た目設定 loudReact：overlay へ {type:'level', v} を約 15Hz で送る．オフのときは送らない） ----
  function syncLoudTimer() {
    const on = !!S.loudReact && engine.running;
    if (on && !engine.loudTimer) { engine.loudSent = -1; engine.loudTimer = setInterval(sendLoud, 66); }
    else if (!on && engine.loudTimer) { clearInterval(engine.loudTimer); engine.loudTimer = null; engine.lastLv = 0; }
  }
  function sendLoud() {
    if (!engine.mic || !engine.mic.stream) return;
    const now = performance.now(), dt = Math.min(0.3, (now - (engine.loudAt || now)) / 1000); engine.loudAt = now;
    const x = Math.max(0, Math.min(1, (engine.mic.measure() + 40) / 30));       // -40〜-10 dBFS → 0〜1
    let v = x * x;                                                            // 普通の声ではあまり動かさず，叫ぶと大きく
    v = v > engine.lastLv ? v : Math.max(v, engine.lastLv - dt * 3);             // 立上りは即，下がりは約 0.3 秒
    engine.lastLv = v;
    const out = Math.round(v * 100) / 100;
    if (out === engine.loudSent) return;
    engine.loudSent = out;
    broadcast({ type: 'level', v: out });                                    // スカラーのみ（OBS の emit_event は配列を落とすため）
  }
  function initMic() {
    const mic = engine.mic;
    if (!mic) { $('#micBox').hidden = true; return; }
    mic.addEventListener('devices', renderMicSelect);
    mic.addEventListener('level', onMicLevel);
    mic.addEventListener('fallback', () => toast(t('msgMicFallback'), 'err'));
    mic.addEventListener('ended', async (e) => {
      if (!engine.running) return;
      // タブの共有が終わった（「共有を停止」・タブを閉じた）：既定マイクには切り替えず止める
      if (e.detail && e.detail.tab) { stopWithMessage(t('msgTabEnded'), false); return; }
      // 使用中のマイクが外れた：既定マイクに戻して認識を続ける
      toast(t('msgMicEnded'), 'err');
      try { await mic.open(null); } catch (e) { return; }
      if (engine.recognizer) engine.recognizer.configure({ audioTrack: mic.outTrack, fallbackTrack: mic.rawFallback });
      if (uiState.mic2DeviceId) mic.setSecond(uiState.mic2DeviceId);
    });
    mic.addEventListener('route', syncAudioTrack);
    mic.addEventListener('gate', e => {
      const closed = !e.detail.open && mic.gateOn && mic.gateReady;
      $('#micGateTag').hidden = !closed; $('#micBox').classList.toggle('gated', closed);
      if (e.detail.unsupported) updateMicProcUI();
    });
    mic.addEventListener('second', e => { if (!e.detail.ok) toast(t('mic2Failed'), 'err'); });
    const apply = () => { mic.configure(micOpts()); renderMicAdv(); if (!uiState.micGateOn) { $('#micGateTag').hidden = true; $('#micBox').classList.remove('gated'); } updateMicProcUI(); };
    $('#micGain').addEventListener('input', e => { uiState.micGain = Number(e.target.value); apply(); });
    $('#micGateOn').addEventListener('change', e => { uiState.micGateOn = e.target.checked; apply(); });
    $('#micGate').addEventListener('input', e => { uiState.micGateDb = Number(e.target.value); apply(); });
    $('#mic2Vol').addEventListener('input', e => { uiState.mic2Vol = Number(e.target.value); apply(); });
    ['#micGain', '#micGateOn', '#micGate', '#mic2Vol'].forEach(sel => $(sel).addEventListener('change', () => ui.save({ micGain: uiState.micGain, micGateOn: !!uiState.micGateOn, micGateDb: uiState.micGateDb, mic2Vol: uiState.mic2Vol })));
    $('#mic2Select').addEventListener('change', e => {
      uiState.mic2DeviceId = e.target.value; ui.save({ mic2DeviceId: e.target.value });
      if (engine.running && mic.stream && !noTrack()) mic.setSecond(e.target.value);
    });
    $('#btnMute').addEventListener('click', () => setMuted(!engine.muted));
    window.addEventListener('keydown', e => {
      if (e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && (e.code === 'KeyM' || e.key.toLowerCase() === 'm')) { e.preventDefault(); setMuted(!engine.muted); }
    });
    mic.configure(micOpts()); renderMicAdv(); updateMuteUI();
    $('#micSelect').addEventListener('change', e => {
      uiState.micDeviceId = e.target.value; ui.save({ micDeviceId: e.target.value });
      updateMicUI(); updateMicProcUI();
      restartEngine();       // 認識中ならストリームを開き直して認識を再起動
    });
    mic.refreshDevices(); updateMicUI();
  }

  function setMicPill(st) {
    const p = $('#pillMic');
    p.className = 'pill ' + (st.running ? (st.listening ? 'on' : 'busy') : '');
    p.querySelector('span').textContent = st.running ? (st.listening ? t('pillMicListen') : t('pillMicOn')) : t('pillMicOff');
  }
  function setPill(sel, cls, text) { const p = $(sel); p.className = 'pill ' + (cls || ''); p.querySelector('span').textContent = text; }

  // ======================================================================
  // 翻訳（Chrome API 状態・モデル DL）
  // ======================================================================
  let modelCheckGen = 0;
  async function refreshTranslatorUI() {
    const gen = ++modelCheckGen;
    const tr = engine.translator;
    tr.method = S.translationMethod; tr.gasKey = S.gasKey;
    const ok = await tr.checkChrome();
    const st = $('#chromeApiStatus');
    st.textContent = ok ? t('chromeApiOk') : t('chromeApiNo');
    st.className = 'status ' + (ok ? 'ok' : 'warn');
    $('#rowGas').style.opacity = (S.translationMethod === 'gas' || !ok) ? 1 : .6;
    // 逐次翻訳：GAS で訳すときは別のチェック（既定オフ・注意の確認つき）を出す．Chrome 内蔵のチェックとは別々に覚える
    const via = tr.liveVia;
    $('#lblTransLive').hidden = via === 'gas'; $('#lblTransLiveGas').hidden = via !== 'gas';
    $('#rowTransLive').style.opacity = via ? 1 : .6;
    // モデル状態バッジ
    let needDl = false;
    await Promise.all(S.trans.map(async (l, i) => {
      const b = $('#modelBadge' + i);
      if (!l || l === 'none' || S.translationMethod !== 'chrome' || !ok) { b.hidden = true; return; }
      const s = await tr.chromeModelStatus(S.recog, l);
      if (gen !== modelCheckGen) return;      // 古いチェック結果は捨てる
      b.hidden = false;
      const map = { available: ['ok', t('modelReady')], downloadable: ['warn', t('modelDl')], downloading: ['warn', t('modelDling')], unavailable: ['err', t('modelNo')], unknown: ['', '?'] };
      const [cls, label] = map[s] || ['', s];
      b.className = 'badge ' + cls; b.textContent = label;
      if (s === 'downloadable') needDl = true;
    }));
    if (gen === modelCheckGen) $('#btnDownloadModels').hidden = !needDl;
  }
  async function downloadModels() {
    const btn = $('#btnDownloadModels'); btn.disabled = true;
    const tr = engine.translator;
    tr._chrome.onDownloadStatusChange = (s) => { $('#chromeApiStatus').textContent = s.message || ''; };
    for (const l of S.trans) { if (l && l !== 'none') { try { await tr.preloadChrome(S.recog, l); } catch (e) { console.warn(e); } } }
    btn.disabled = false;
    refreshTranslatorUI();
  }

  // ======================================================================
  // ローカル認識モデル
  // ======================================================================
  async function refreshLocalModelUI() {
    const el = $('#localModelStatus'), btn = $('#btnInstallLocal'), btnEn = $('#btnInstallEn'), enNote = $('#enModelNote'), delGuide = $('#delGuide');
    const Rc = window.JimakuRecognizer, local = S.recogModel === 'local';
    const a = await Rc.localAvailability(S.recog);
    const present = a === 'available' || a === 'downloading';
    if (local) {
      const map = { available: ['ok', t('localOk')], downloadable: ['warn', t('localDl')], downloading: ['warn', t('localDling')], unavailable: ['err', t('localNo')], unknown: ['', t('localUnknown')] };
      const [cls, label] = map[a] || ['', a];
      el.className = 'status ' + cls; el.textContent = label;
    } else {
      // クラウド選択でも，Chrome は入っているローカルモデルを使うことがある
      el.className = 'status warn'; el.textContent = present ? t('localCloudWarn') : '';
    }
    btn.hidden = !local || a !== 'downloadable';
    delGuide.hidden = !present;
    if (!present) delGuide.open = false;
    // 認識言語だけ入っていて en-US が無いと，結果が返らないことがある
    let needEn = false;
    if (a === 'available' && !/^en/i.test(S.recog)) needEn = (await Rc.localAvailability('en-US')) !== 'available';
    enNote.hidden = btnEn.hidden = !needEn;
    enNote.textContent = needEn ? t('enModelNote') : '';
  }

  // ======================================================================
  // OBS
  // ======================================================================
  function setObsUI(state, detail) {
    const connected = state === 'connected';
    setPill('#pillObs', connected ? 'on' : (state === 'connecting' ? 'busy' : (state === 'error' ? 'err' : '')), connected ? t('pillObsOn') : t('pillObsOff'));
    $('#btnObsConnect').hidden = connected; $('#btnObsDisconnect').hidden = !connected;
    $('#btnObsAddSource').disabled = !connected; $('#btnObsTest').disabled = !connected;
    const st = $('#obsStatus'); st.textContent = detail || ''; st.className = 'status ' + (connected ? 'ok' : (state === 'error' || state === 'disconnected' && detail ? 'err' : ''));
  }
  async function obsConnect(auto = false) {
    try {
      await engine.obs.connect(S.obs.url || 'ws://localhost:4455', S.obs.password || '', { autoReconnect: true });
      if (!auto) toast(t('msgObsConnected'), 'ok');
      // 表示設定・現在の表示内容の送信は onStatus('connected') 側で行う（自動再接続時も同じ経路）
    } catch (e) {
      if (!auto) toast(t('msgObsFailed'), 'err');
    }
  }
  async function obsAddSource() {
    try {
      const spec = overlaySourceSpec();
      const r = await engine.obs.ensureOverlaySource(spec.url, { localFile: spec.local ? spec.localFile : null });
      toast(r.created ? t('msgObsAdded') : t('msgObsUpdated'), 'ok');
      $('#obsStatus').textContent = (spec.note === 'localhost-http' ? t('obsNoteLocalhost') : spec.note === 'file' ? t('obsNoteFile') : '') ;
      // 読み込み直後に設定を数回送る（ページのロード完了を待つ）
      [800, 2000, 4000].forEach(ms => setTimeout(() => sendObs({ type: 'config', config: displayConfig() }), ms));
    } catch (e) { toast('OBS: ' + (e.message || e), 'err'); }
  }
  async function obsTest() {
    const ok1 = await engine.obs.emitBrowserEvent('jimakuChan', { type: 'config', config: displayConfig() });
    showLine(0, t('msgTest'), '', true);
    if (S.trans[0] && S.trans[0] !== 'none') showLine(1, t('msgTestTrans'), '', true);
    engine.lastFinal = t('msgTest');
    startSpeechTimer(); startTransTimer();
    const st = $('#obsStatus');
    if (ok1) { st.textContent = t('obsTestSent'); st.className = 'status ok'; }
    else { st.textContent = t('obsTestFailed'); st.className = 'status err'; }
  }

  // ======================================================================
  // 表示ウィンドウ（ポップアップ）
  // ======================================================================
  function openPopup() {
    const url = baseUrl() + 'overlay.html?popup=1&cfg=' + b64url(displayConfig());
    const w = window.open(url, 'jimakuChanDisplay', 'popup=yes,width=1280,height=240,left=100,top=100');
    if (!w) { toast(t('popupBlocked'), 'err'); return; }
    engine.popup = w;
    setTimeout(() => { sendLocal({ type: 'config', config: displayConfig() }); resendState(sendLocal); }, 700);
  }

  // ======================================================================
  // 表示モード（設定を隠して字幕だけ．同じ URL で v1 のように運用できる）
  // ======================================================================
  let hintTimer = null;
  let previewBgMode = 'auto';                       // プレビュー背景（auto/color/checker/black）．表示モード中は常に color（クロマキー用）
  function sendPreviewMode() { sendLocal({ type: 'previewMode', mode: document.body.classList.contains('display-mode') ? 'color' : previewBgMode }); }
  function setDisplayMode(on, save = true) {
    document.body.classList.toggle('display-mode', on);
    sendPreviewMode();                              // 表示モードでは背景色（クロマキー用）．iframe 未読込時は load / hello で再送される
    if (save) ui.save({ displayMode: on });
    if (on) { showHint(); }
    else { document.body.classList.remove('show-hint'); }
  }
  function showHint() { document.body.classList.add('show-hint'); clearTimeout(hintTimer); hintTimer = setTimeout(() => document.body.classList.remove('show-hint'), 2500); }
  function toggleDisplayMode() { setDisplayMode(!document.body.classList.contains('display-mode')); }

  // ======================================================================
  // 設定 ⇄ DOM
  // ======================================================================
  function saveSettings() { store.update(S); }
  const saveSettingsDebounced = debounce(saveSettings, 250);

  function bindAll() {
    // data-bind
    $$('[data-bind]').forEach(el => {
      const path = el.dataset.bind;
      const isCheck = el.type === 'checkbox';
      const isNum = el.type === 'number' || el.type === 'range';
      const write = () => {
        const v = isCheck ? el.checked : (isNum ? Number(el.value) : el.value);
        setPath(S, path, v);
        onSettingChanged(path, el);
      };
      el.addEventListener(isCheck || el.tagName === 'SELECT' || el.type === 'color' ? 'change' : 'input', write);
      if (el.type === 'color' || el.type === 'range') el.addEventListener('input', write);
    });
    // segmented
    $$('[data-seg]').forEach(seg => {
      seg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
        setPath(S, seg.dataset.seg, b.dataset.val); syncSeg(seg.dataset.seg); onSettingChanged(seg.dataset.seg, seg);
      }));
    });
    // chips
    $$('[data-chips]').forEach(box => {
      box.querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
        setPath(S, box.dataset.chips, b.dataset.val); syncChips(box.dataset.chips); onSettingChanged(box.dataset.chips, box);
      }));
    });
  }
  function syncSeg(path) {
    const seg = $(`[data-seg="${path}"]`); if (!seg) return;
    const v = String(getPath(S, path));
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.val === v));
  }
  function syncChips(path) {
    const box = $(`[data-chips="${path}"]`); if (!box) return;
    const v = String(getPath(S, path));
    box.querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b.dataset.val === v));
    if (path === 'theme') $('#lBoxColor').parentElement.style.opacity = (v === 'box' || v === 'pill') ? 1 : .55;
  }
  function syncNums() { $$('[data-num]').forEach(el => { el.textContent = getPath(S, el.dataset.num); }); }

  /** S → DOM 全反映 */
  function renderAll() {
    $$('[data-bind]').forEach(el => {
      const v = getPath(S, el.dataset.bind);
      if (el.type === 'checkbox') el.checked = !!v;
      else if (v !== undefined && v !== null) el.value = v;
    });
    $$('[data-seg]').forEach(seg => syncSeg(seg.dataset.seg));
    $$('[data-chips]').forEach(box => syncChips(box.dataset.chips));
    syncNums();
    renderStyleRows();
    renderPresetSelect();
    $('#overlayUrl').value = overlayUrl(true);
    syncLoudTimer();
  }

  function onSettingChanged(path, el) {
    // GAS での逐次翻訳：回数制限の注意を読んで，それでもという人だけオンにする
    if (path === 'transLiveGas' && S.transLiveGas && !window.confirm(t('confirmLiveGas'))) { S.transLiveGas = false; if (el) el.checked = false; }
    syncNums();
    saveSettingsDebounced();
    // 表示に関わるもの → overlay へ
    if (/^(theme|anim|boxColor|boxRadius|strokeMode|lines|bgcolor|bgTransparent|textAlign|vAlign|whiteSpace|lineSpacing|interim|loud)/.test(path)) pushConfig();
    if (path === 'theme') syncChips('theme');
    if (path === 'loudReact') syncLoudTimer();
    if (/^(recog|shortPause|recogModel|recogMode|wordBoost)/.test(path)) {
      if (el && el.dataset && el.dataset.restart) restartEngine(); else if (path === 'recogModel' || path === 'recogMode') restartEngine();
    }
    if (path === 'recogModel' || path === 'recog') refreshLocalModelUI();
    if (/^(recog$|trans\.|translationMethod|gasKey)/.test(path)) refreshTranslatorUI();
    if (/^(recog$|trans\.|transLive$|transLiveGas$|translationMethod|gasKey)/.test(path)) liveReset(true);   // 逐次翻訳：言語や方式が変わったら途中の訳は捨てる
    if (/^(recog$|trans\.|filterOn|extraBad|extraGood)/.test(path)) rebuildFiltersDebounced();
    if (/^trans\.(\d)/.test(path)) { const k = Number(RegExp.$1); if (!S.trans[k] || S.trans[k] === 'none') clearLines([k + 1], false); }
    if (path === 'wordReplace') { rebuildReplace(); updateFilterTest(); }
    if (path.startsWith('obs.')) { /* 保存のみ */ }
    if (path === 'timer' && !(S.timer > 0)) { stopSpeechTimer(); clearTimeout(engine.transTimer); engine.transTimer = null; }
  }
  const rebuildFiltersDebounced = debounce(rebuildFilters, 500);

  // ---- 文字スタイル表 ---------------------------------------------------
  const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  function fontOptionsHtml(current) {
    const local = engine.localFonts || [];
    const known = FONTS.includes(current) || local.includes(current);
    const opt = f => `<option value="${escAttr(f)}" style="font-family:'${escAttr(f)}'"${f === current ? ' selected' : ''}>${escAttr(FONT_LABEL[f] || f)}</option>`;
    let h = `<optgroup label="${t('fontGroupWeb')}">` + FONTS.map(opt).join('') + '</optgroup>';
    if (local.length) h += `<optgroup label="${t('fontGroupLocal')}">` + local.map(opt).join('') + '</optgroup>';
    h += `<option value="__direct__"${known ? '' : ' selected'}>${t('fontDirect')}</option>`;
    return h;
  }
  async function loadLocalFonts() {
    if (!('queryLocalFonts' in window)) { toast(t('localFontsUnsupported'), 'err'); return; }
    try {
      const list = await window.queryLocalFonts();
      const fams = [...new Set(list.map(f => f.family))].sort((a, b) => a.localeCompare(b, 'ja'));
      engine.localFonts = fams;
      try { localStorage.setItem('jimakuChan_v2_localFonts', JSON.stringify(fams)); } catch (e) {}
      renderStyleRows();
      toast(t('localFontsLoaded', fams.length), 'ok');
    } catch (e) { toast(t('localFontsDenied'), 'err'); }
  }
  function renderStyleRows() {
    const names = ['rowRecog', 'rowTrans1', 'rowTrans2', 'rowTrans3'];
    const tb = $('#styleRows'); tb.innerHTML = '';
    S.lines.forEach((l, i) => {
      const tr = document.createElement('tr');
      const known = FONTS.includes(l.font) || (engine.localFonts || []).includes(l.font);
      tr.innerHTML = `
        <td>${t(names[i])}</td>
        <td><div class="row" style="margin:0;flex-wrap:nowrap"><select data-font="${i}">${fontOptionsHtml(l.font)}</select><input type="text" data-fontdirect="${i}" value="${known ? '' : (l.font || '')}" placeholder="${t('fontDirectPh')}" style="width:9em"${known ? ' hidden' : ''}></div></td>
        <td><input type="color" data-line="${i}.color" value="${l.color}"></td>
        <td><input type="color" data-line="${i}.strokeColor" value="${l.strokeColor}"></td>
        <td><div class="rangecell"><input type="range" data-line="${i}.size" min="0" max="80" step="0.5" value="${l.size}" title="0 = この行を表示しない"><span class="num">${l.size}</span><span class="unit">pt</span></div></td>
        <td><div class="rangecell"><input type="range" data-line="${i}.weight" min="100" max="900" step="100" value="${l.weight}"><span class="num">${l.weight}</span></div></td>
        <td><div class="rangecell"><input type="range" data-line="${i}.strokeWidth" min="0" max="20" step="0.5" value="${l.strokeWidth}"><span class="num">${l.strokeWidth}</span><span class="unit">pt</span></div></td>
        <td style="text-align:center"><input type="checkbox" data-line="${i}.nowrap"${l.nowrap ? ' checked' : ''} title="${t('thNowrapTip')}"></td>`;
      tb.appendChild(tr);
    });
    tb.querySelectorAll('[data-line]').forEach(el => {
      const [i, k] = el.dataset.line.split('.');
      const h = () => { S.lines[i][k] = (el.type === 'range') ? Number(el.value) : (el.type === 'checkbox' ? el.checked : el.value); const n = el.parentElement.querySelector('.num'); if (n) n.textContent = el.value; onSettingChanged('lines', el); };
      el.addEventListener('input', h); el.addEventListener('change', h);
    });
    tb.querySelectorAll('[data-font]').forEach(sel => {
      sel.addEventListener('change', () => {
        const i = sel.dataset.font; const direct = tb.querySelector(`[data-fontdirect="${i}"]`);
        if (sel.value === '__direct__') { direct.hidden = false; direct.focus(); if (direct.value) { S.lines[i].font = direct.value; onSettingChanged('lines', sel); } }
        else { direct.hidden = true; S.lines[i].font = sel.value; onSettingChanged('lines', sel); }
      });
    });
    tb.querySelectorAll('[data-fontdirect]').forEach(inp => {
      inp.addEventListener('input', debounce(() => { const i = inp.dataset.fontdirect; if (inp.value.trim()) { S.lines[i].font = inp.value.trim(); onSettingChanged('lines', inp); } }, 300));
    });
  }

  // ---- プリセット --------------------------------------------------------
  function renderPresetSelect() {
    const sel = $('#presetSelect');
    sel.innerHTML = store.list(window.i18n.lang).map(p => `<option value="${p.id}">${p.name}</option>`).join('');
    sel.value = store.currentId;
    document.title = 'jimakuChan: ' + t('appName') + ' [' + sel.options[sel.selectedIndex].text + ']';
  }
  function selectPreset(id) {
    S = store.select(id);
    renderAll();
    afterSettingsReplaced();
  }
  function afterSettingsReplaced() {
    pushConfig(); rebuildReplace(); rebuildFilters(); refreshTranslatorUI(); refreshLocalModelUI(); updateTransCount();
    if (engine.running) restartEngine();
  }

  // ---- 翻訳言語セレクト -------------------------------------------------
  function fillTransSelects() {
    const opt = ([v, l]) => `<option value="${v}">${l}</option>`;
    $$('.trans-select').forEach((sel, k) => { sel.innerHTML = TRANS_LANGS().map(opt).join(''); if (S && S.trans) sel.value = S.trans[k] || 'none'; });
    const rs = $('select[data-bind="recog"]');
    if (rs) { rs.innerHTML = recogLangOptions().map(opt).join(''); if (S && S.recog) rs.value = S.recog; }
  }

  // ---- 保存・読込・起動ファイル -----------------------------------------
  function downloadFile(content, name, type = 'application/json') {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportSettings() { saveSettings(); downloadFile(store.exportJSON(), 'jimakuChan_settings.json'); toast(t('msgSaved'), 'ok'); }
  function importSettings() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => { try { S = store.importJSON(String(r.result)); renderAll(); afterSettingsReplaced(); toast(t('msgImported'), 'ok'); } catch (e) { toast(t('msgImportErr'), 'err'); } };
      r.readAsText(f);
    };
    inp.click();
  }
  function makeLauncher(os) {
    const url = baseUrl() + 'index.html';
    const flags = '--disable-features=CalculateNativeWinOcclusion,UseEcoQoSForBackgroundProcess --disable-background-timer-throttling --disable-renderer-backgrounding --autoplay-policy=no-user-gesture-required';
    if (os === 'win') {
      const c = `@echo off\r\nset "JIMAKU_PROFILE=%LOCALAPPDATA%\\Google\\Chrome\\User Data\\user_jimaku_001"\r\nstart "" chrome.exe ${flags} --user-data-dir="%JIMAKU_PROFILE%" --new-window "${url}"\r\nexit /b\r\n`;
      downloadFile(c, 'jimakuChan_nonStop.bat', 'text/plain');
    } else {
      const c = `#!/bin/sh\n"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ${flags} --user-data-dir="$HOME/Library/Application Support/Google/Chrome/user_jimaku_001" --new-window "${url}" &\n`;
      downloadFile(c, 'jimakuChan_nonStop.command', 'text/plain');
    }
  }

  // ======================================================================
  // 初期化
  // ======================================================================
  function initTabs() {
    $$('#tabs button').forEach(b => b.addEventListener('click', () => {
      $$('#tabs button').forEach(x => x.classList.toggle('on', x === b));
      $$('.tabpane').forEach(p => p.classList.toggle('on', p.dataset.pane === b.dataset.tab));
      ui.save({ tab: b.dataset.tab });
    }));
    if (uiState.tab) { const b = $(`#tabs button[data-tab="${uiState.tab}"]`); if (b) b.click(); }
  }
  function initLang() {
    const lang = uiState.lang || 'ja';
    const apply = (l) => {
      window.i18n.setLanguage(l);
      $('#langJa').classList.toggle('on', l === 'ja'); $('#langEn').classList.toggle('on', l === 'en');
      ui.save({ lang: l });
      renderMicSelect(); updateMuteUI(); updateMicProcUI(); fillTransSelects(); renderStyleRows(); renderPresetSelect(); setMicPill({ running: engine.running, listening: engine.recognizer && engine.recognizer.listening });
      setObsUI(engine.obs.connected ? 'connected' : 'disconnected', '');
      $$('#tabs button').forEach(() => {});
      refreshTranslatorUI(); refreshLocalModelUI(); rebuildFilters();
    };
    $('#langJa').addEventListener('click', () => apply('ja'));
    $('#langEn').addEventListener('click', () => apply('en'));
    apply(lang);
  }
  function initPreview() {
    const modes = ['auto', 'color', 'checker', 'black'];
    let idx = 0;
    const btn = $('#btnPreviewBg');
    const label = () => { const m = modes[idx]; btn.textContent = m === 'checker' ? t('previewBgChecker') : m === 'black' ? t('previewBgBlack') : (m === 'color' ? t('previewBg') : t('previewBg') + ' (auto)'); };
    btn.addEventListener('click', () => { idx = (idx + 1) % modes.length; previewBgMode = modes[idx]; sendPreviewMode(); label(); });
    label();
    $('#btnPreviewTall').addEventListener('click', () => { const c = $('#previewCard'); c.classList.toggle('tall'); $('#btnPreviewTall').textContent = c.classList.contains('tall') ? t('previewSmall') : t('previewTall'); });
    $('#previewFrame').addEventListener('load', () => { sendLocal({ type: 'config', config: displayConfig() }); sendPreviewMode(); resendState(sendLocal); });
  }

  function init() {
    $('#verBadge').textContent = 'v' + VERSION; $('#footVer').textContent = 'Version ' + VERSION;
    fillTransSelects();
    bindAll();
    renderAll();
    initTabs();
    initLang();
    initPreview();
    initMic();
    rebuildReplace(); rebuildFilters(); refreshTranslatorUI(); refreshLocalModelUI();

    // ボタン
    $('#btnStart').addEventListener('click', startEngine);
    $('#btnStop').addEventListener('click', () => stopEngine(false));
    $('#btnPopup').addEventListener('click', openPopup); $('#btnPopup2').addEventListener('click', openPopup);
    $('#btnDisplayMode').addEventListener('click', () => setDisplayMode(true)); $('#btnDisplayMode2').addEventListener('click', () => setDisplayMode(true));
    // 字幕表示領域（プレビュー）のクリックで表示モードを出入りする（v1 と同じ操作感・2026-08-27 西村指示）
    window.addEventListener('message', e => { if (e.data && e.data.jimakuChanEvent === 'click') toggleDisplayMode(); });
    $('#previewCard').querySelector('.frame').addEventListener('click', e => { if (!e.target.closest('.hud')) toggleDisplayMode(); });   // iframe の外側（枠）をクリックした場合
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('display-mode')) setDisplayMode(false); });
    window.addEventListener('mousemove', () => { if (document.body.classList.contains('display-mode')) showHint(); });
    if (uiState.displayMode) setDisplayMode(true, false);      // 前回表示モードで終わっていれば同じ URL で表示モードから始まる
    $('#presetSelect').addEventListener('change', e => selectPreset(e.target.value));
    $('#btnPresetSave').addEventListener('click', () => { saveSettings(); toast(t('msgSaved'), 'ok'); });
    $('#btnPresetReset').addEventListener('click', () => { S = store.reset(); renderAll(); afterSettingsReplaced(); toast(t('msgReset')); });
    $('#btnDownloadModels').addEventListener('click', downloadModels);
    $('#btnInstallLocal').addEventListener('click', async () => { $('#localModelStatus').textContent = t('localDling'); await window.JimakuRecognizer.installLocal(S.recog); refreshLocalModelUI(); });
    $('#btnInstallEn').addEventListener('click', async () => { $('#enModelNote').textContent = t('localDling'); await window.JimakuRecognizer.installLocal('en-US', false); refreshLocalModelUI(); });
    $('#btnNoResultHelp').addEventListener('click', () => {
      const target = !$('#btnInstallEn').hidden ? $('#btnInstallEn') : $('#localModelStatus');
      const d = target.closest('details'); if (d) d.open = true;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.focus && target.focus();
    });
    $('#btnCopyChromeUrl').addEventListener('click', () => { navigator.clipboard.writeText($('#delUrlText').textContent).then(() => toast(t('msgCopied'), 'ok')); });
    $('#btnObsConnect').addEventListener('click', () => obsConnect(false));
    $('#btnObsDisconnect').addEventListener('click', () => engine.obs.disconnect());
    $('#btnObsAddSource').addEventListener('click', obsAddSource);
    $('#btnObsTest').addEventListener('click', obsTest);
    $('#btnCopyOverlay').addEventListener('click', () => { navigator.clipboard.writeText($('#overlayUrl').value).then(() => toast(t('msgCopied'), 'ok')); });
    $('#btnExport').addEventListener('click', exportSettings);
    $('#btnImport').addEventListener('click', importSettings);
    $('#btnBatWin').addEventListener('click', () => makeLauncher('win'));
    $('#btnBatMac').addEventListener('click', () => makeLauncher('mac'));
    $('#filterTestIn').addEventListener('input', updateFilterTest);
    $('#btnLocalFonts').addEventListener('click', loadLocalFonts);
    try { engine.localFonts = JSON.parse(localStorage.getItem('jimakuChan_v2_localFonts') || '[]'); if (engine.localFonts.length) renderStyleRows(); } catch (e) {}
    $('#btnMigrate').hidden = !store.hasV1();
    $('#btnMigrate').addEventListener('click', () => { localStorage.removeItem('jimakuChan_v2_presets'); store.load(); S = store.get(store.currentId); renderAll(); afterSettingsReplaced(); toast(t('migrated'), 'ok'); });
    if (store.data.migratedFromV1 && !uiState.migrateNoticeShown) { toast(t('migrated'), 'ok'); ui.save({ migrateNoticeShown: true }); }

    // プレビューへ初期設定（iframe の load を取り逃した場合の保険）
    showWelcome();
    setTimeout(() => { sendLocal({ type: 'config', config: displayConfig() }); sendPreviewMode(); resendState(sendLocal); }, 900);

    // テーマ（既定ライト）
    const applyTheme = (th) => { document.documentElement.dataset.theme = th; $('#themeToggle').textContent = th === 'dark' ? '☀️' : '🌙'; ui.save({ theme: th }); };
    applyTheme(uiState.theme || 'light');
    $('#themeToggle').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

    // 自動開始（既定 ON）：ページを開いたらすぐ認識
    if (S.autoStart !== false) setTimeout(() => startEngine(), 400);

    // OBS
    engine.obs.onStatus = (state, detail) => {
      setObsUI(state, detail);
      if (state === 'connected') {
        // 接続（再接続）直後：表示設定と現在の表示内容を送り，以後は定期送信
        sendObs({ type: 'config', config: displayConfig() });
        resendState(sendObs);
        startObsHeartbeat();
      } else if (state === 'disconnected' || state === 'error') stopObsHeartbeat();
    };
    setObsUI('disconnected', '');
    if (S.obs.auto) setTimeout(() => obsConnect(true), 500);

    // BroadcastChannel: 表示側からの hello に設定を返す
    if (engine.bc) engine.bc.onmessage = (e) => { if (e.data && e.data.type === 'hello') { sendLocal({ type: 'config', config: displayConfig() }); sendPreviewMode(); resendState(sendLocal); } };

    // 翻訳ステータス
    engine.translator.onStatus = (text, level) => { /* pill 側で表示 */ };

    // 認識中にタブを閉じようとしたら確認
    window.addEventListener('beforeunload', (e) => { if (engine.running) { e.preventDefault(); e.returnValue = ''; } });

    // 秘密のショートカット: Ctrl/Cmd+Shift+D で表示ウィンドウ
    window.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); openPopup(); } });

    window.jimakuApp = { get S() { return S; }, store, engine, live, showLine, startEngine, stopEngine, displayConfig, overlayUrl };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
