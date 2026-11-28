# jimakuChan v2 (音声認識字幕ちゃん)

ブラウザだけで動く，配信者向けリアルタイム音声認識・翻訳字幕．インストール不要・無料・超軽量．  
**https://sayonari.github.io/jimakuChan/v2/**（β）／ 従来版：https://sayonari.github.io/jimakuChan/

## v2 の設計ポリシー
1. **導入が簡単**（ここに全振り）：Chrome で開く → マイク許可 → 「認識をはじめる」
2. **機能は絞る**：認識・翻訳（最大3言語）・見た目・伏字・OBS 連携・棒読みちゃん
3. **安定・超軽量**：認識は Chrome（Google）に任せ，ページ側は表示と配信だけ．PC の性能に依存しない
4. **縁取りは外側にだけ伸びる**：同じ文字列を同じボックスに重ねて描画（後述）．改行位置がずれない

## ファイル構成
```
index.html        設定画面 ＋ エンジン（認識・翻訳・伏字・タイマー・OBS 送信）
overlay.html      字幕の表示専用ページ（プレビュー iframe／表示ウィンドウ／OBS ブラウザソース で共通）
css/app.css       設定画面のスタイル
css/overlay.css   字幕表示のスタイル（縁取り・テーマ・アニメ）
js/app.js         設定画面ロジック（設定 ⇄ DOM，エンジン制御，配信）
js/overlay.js     表示ページ（BroadcastChannel / DOM イベント / postMessage で受信）
js/mic.js         マイク選択（デバイス一覧・getUserMedia）・入力レベル計測（AnalyserNode / dBFS）・音声処理（ゲイン／ノイズゲート／2 つ目の入力／ミュート）
js/recognizer.js  Web Speech API 音声認識（2 インスタンス交互・自動再開・ローカルモデル対応）
js/translator.js  翻訳（Chrome 内蔵 Translator API → GAS フォールバック）
js/chrome_translator.js  Chrome Translator API ラッパ（v1 から継承）
js/filter.js      伏字フィルタ（goodBadWordlist 読込・単語境界判定）
js/obs.js         obs-websocket v5 クライアント（依存なし）
js/presets.js     設定スキーマ・プリセット・保存/読込・v1 からの移行
js/i18n.js        UI 多言語（日本語 / English）
js/bouyomichan_client.js  棒読みちゃん WebSocket（キュー付き）
font/, font.css   同梱フォント
tools/promo_video/  紹介動画の全自動生成ツール（Playwright + ffmpeg + say）
```

## 動作の流れ
```
Chrome(index.html)  ── 音声認識 ──▶ 語句置換 → 伏字 → 表示メッセージ {type:'text', slot, text, interim}
      │                                          │
      │  postMessage      ┌───────────────────────┼─────────────────────────┐
      ▼                   ▼                       ▼                         ▼
 プレビュー iframe   表示ウィンドウ(popup)   OBS ブラウザソース          OBS テキストソース(任意)
 overlay.html        overlay.html?popup=1     overlay.html               SetInputSettings
                     (BroadcastChannel)      (obs-websocket → obs-browser emit_event)
```
- 表示設定も同じ経路で `{type:'config'}` として配るので，設定画面でいじった見た目が OBS 側にも即反映される
- ⚠️ obs-websocket の `emit_event` は libobs の `obs_data` を経由するため，**数値・文字列だけの配列は空配列に落ちる**（`obs_data_add_json_array` がオブジェクト以外の要素を捨てる）．
  そこで OBS 向けには各メッセージに `json: JSON.stringify(msg)` を同梱し，overlay 側は `json` があればそれを優先して読む（2026-08-17，「OBS だけ字幕が消えない」の原因）
- OBS 接続中は 10 秒ごとに `{type:'config'}` を再送し，overlay 側は受け取った設定を localStorage に保存する．
  再読み込み時は URL の `cfg`（ソース追加時点）と保存済み設定の `ts` を比べて新しい方を使う → OBS で「再読み込み」しても位置や見た目が戻らない
- OBS 連携は OBS 28+ 同梱の WebSocket（ツール → WebSocket サーバー設定）を使う．「現在のシーンに字幕を追加」を押すとブラウザソースを自動作成する
- 旧来の「ウィンドウキャプチャ＋クロマキー」は「表示モード」（設定を隠して字幕だけ，クリック／Esc で戻る）で．表示モードは記憶され，次回は同じ URL を開くだけで字幕画面になる（v1 と同じ運用）

## 入力の音声処理・声量反応・ミュート（すべて既定オフ）
`SpeechRecognition.start(audioTrack)` に対応した Chrome だけで有効（未対応なら自動で無効表示）．設定は「基本」タブのマイク欄．
- **入力の調整**（折りたたみ）：音量（-12〜+24 dB）／ノイズゲート（しきい値 -70〜-30 dBFS，閉じるときは約 200ms でなめらかに）／**2 つ目の入力**（コラボ相手・ゲームの音声を混ぜる＋音量 0〜200%）．端末依存なので UI ストレージ（`jimakuChan_v2_ui`）に保存し，プリセットには入れない
  - 経路：`source → GainNode → ミックス → ゲート(AudioWorklet) → ミュート → MediaStreamAudioDestinationNode`．処理後の track を認識に渡し，メーターも処理後の音を表示（ゲートで閉じている間は表示を暗くして「ゲート閉」）
  - 音量 0 dB・ゲートなし・2 つ目なしのときは**生の track**を渡す．AudioContext が suspended（ページを開いて最初の操作の前）の間も生の track（処理後 track は無音になるため）．最初のクリック／キー操作で running になったら処理後 track に切り替えて認識を 1 回だけ再起動する．処理後 track を `start(track)` が拒否したら生の track にフォールバック（`recognizer.js` の `fallbackTrack` / `trackrejected`）
  - ゲートの AudioWorklet は Blob URL（file:// では data URL）から読み込む．読み込めなければゲートだけ無効
- **声の大きさで字幕が反応**（見た目タブ「声の大きさ」）：オンにすると，エンジンが約 15Hz で `{type:'level', v:0〜1}` を overlay へ送り，**認識中の行**（確定前）を拡大＋グロー（弱 1.18 倍／中 1.35 倍／強 1.6 倍＋軽い揺れ）．確定済みの行・翻訳行は動かさない．`v` は数値 1 個だけ（OBS の `emit_event` は配列を落とすため）．オフのときは何も送らない．設定（`loudReact` / `loudStrength`）はプリセットに入る
  - 縁取りの 2 層方式（`.txt::before`）を壊さないよう，`transform` は行コンテナ（`.line.loud-live`）にかけ，`transform-origin` は配置（左/中央/右・上/中/下）に合わせる
- **ミュート**：マイク欄のボタン／`Ctrl+Shift+M`（ページにフォーカスがあるとき）．ミュート中は track を無音（`track.enabled=false`＋gain 0）にし，途中結果を消し，結果を受けても表示しない．メーター横に「ミュート中」を表示．`start(track)` 未対応の Chrome では認識を stop/start する
- テスト：`node tools/promo_video/test_audio_features.mjs`（Chromium のフェイクマイク．サーバー不要）

## 縁取りの描画（v1 の 3 層方式 → v2 の 2 層方式）
```html
<span class="txt" data-text="同じ文字列">同じ文字列</span>
.txt::before { content: attr(data-text); position:absolute; inset:0; -webkit-text-stroke: calc(縁 * 2) 色; z-index:-1 }
```
前面の塗りと同じ要素・同じ幅・同じフォントで擬似要素にストロークを描くため，改行位置は必ず一致し，
ストロークの内側半分は塗りに隠れて「外側にだけ太くなる」．（`paint-order: stroke fill` 対応ブラウザなら 1 層でも可）

## 1 行表示（行ごとの「1行表示」チェック）
「見た目 → 文字」の表で行ごとに **1行表示** をオンにすると，その行は折り返さず 1 行で表示し，長い文でも**最新の部分（右端）が常に見える**．
表示内容の更新・消え方は通常表示と同じ（新しい文で置き換わり，無音タイマーで消える）．認識行だけ 1 行にして，翻訳は複数行で折り返す，という組合せもできる．
実装：`.line[data-wrap="nowrap"]{direction:rtl}` で溢れを左側に逃がし，中の `.txt` を `direction:ltr` に戻す．
（2026-08-17 まで存在した「過去の確定文を同じ行に蓄積して左へ流す」動作は廃止：前の文が残って見えるため）

## 逐次翻訳（話している途中から翻訳を出す）
翻訳の設定にある「話している途中から翻訳を出す（逐次翻訳）」がオンのとき，認識が確定する前の文も訳して，翻訳の行を途中結果として書き換えていく．確定したら全文を訳し直して置き換える．
- **既定はオン**（Chrome 内蔵翻訳のとき）．2026-11-27 の更新時に，既存の利用者の保存値も一度だけオンにそろえた（その後にオフにした分はそのまま）
- **更新間隔**：ミリ秒で指定（既定 1000．500：こまめ／1000：普通／2000：ゆっくり．下限 250）．翻訳は同時に 1 本だけ走らせ，待っている間に来た途中結果は最新の 1 つだけ訳す．前の翻訳にかかった時間と同じだけ休むので，遅い PC や 3 言語同時では自動で間隔が広がる
- 翻訳 1・2・3 は 1 回分をまとめて訳し，同じ瞬間にそろって書き換える
- **確定訳の最低表示時間**：確定訳が出てから 1〜3 秒（訳が長いほど長い）は，次の文の途中の訳で上書きしない．その間に届いた途中の訳は最新の 1 つだけ取っておき，時間が来たら出す．次の確定訳は待たずに出す
- **途中の訳の末尾は出さない**：書き換わるのはほとんど訳の末尾なので，最後の 2 語（日本語・中国語など空白で区切らない言語は 4 文字）を隠して，見えている部分を安定させる．確定後の翻訳が出せなかったときは，隠していない途中の訳を確定扱いで残す
- **Google 翻訳 (GAS) では既定オフ**：GAS は 1 日の回数制限があるため，チェックは Chrome 内蔵用とは別に覚える．オンにするときは注意の確認が出て，OK した人だけオンになる．オンでも開始間隔は 2 秒以上，失敗（上限・通信エラー）したら途中の訳だけ 30 秒休む．Chrome 内蔵の途中の訳が失敗しても GAS へは回さない
- 確定・停止・ミュート・言語や方式の変更で，走っていた途中の訳は捨てる
- テスト：`node tools/promo_video/test_live_trans.mjs`・`node tools/promo_video/test_live_default.mjs`（認識は fake_sr.js，翻訳はモック．サーバー不要）

## 伏字（センシティブワード）
- 単語リストは [goodBadWordlist](https://github.com/sayonari/goodBadWordlist) から認識言語・翻訳言語ごとに取得
- ラテン文字などは**単語単位**，ハングルは語頭境界，日本語・中国語は部分一致＋GoodList 保護
- ユーザー独自の追加語／除外語も設定できる（フィルタ・辞書タブ）

## 更新履歴（2026-10 以降の主なもの）
| 日付 | 内容 |
|---|---|
| 2026-11-28 | 逐次翻訳：確定訳の最低表示時間（1〜3 秒）／途中の訳の末尾 2 語を出さない／Google 翻訳 (GAS) では既定オフ・オンにするときに回数制限の注意・更新は 2 秒に 1 回まで |
| 2026-11-27 | 逐次翻訳（話している途中から翻訳を出す）を追加・更新間隔つき．既定をオンにし，既存の利用者も一度だけオンにそろえた |
| 2026-10-14 | 音声入力に「Chrome のタブの音声」を追加，欄名を「音声入力」に．従来版（v1）の伏字を v2 と同じ単語境界方式に |
| 2026-10-11 | マイクを選ぶと認識が始まらない環境への対処（Issue #14）：マイクのプルダウンに「マイク選択を使わない」を追加，検出したら自動で切り替えて保存 |
| 2026-10-09 | マイク選択・入力レベルメーター，音量／ノイズゲート，2 つ目の入力，ミュート，声の大きさで字幕が反応．Edge は 16kHz 化 |
| 2026-10-09 | ローカル音声認識モデルの混入対策（クラウド選択時の警告・英語モデル同時取得・無反応検出・削除案内） |
| 2026-10-06 | 日本語・中国語の認識結果で形態素間のスペースを詰める（韓国語・英語はそのまま） |

## 開発
- ローカル確認：リポジトリ直下で `python run_server.py` → https://localhost:4443/v2/（OBS 用に http://localhost:4444/v2/ も併設）
- `file://` でも設定画面・プレビューは動く（BroadcastChannel は同一ブラウザ内の別ウィンドウで有効）
- 紹介動画：`cd tools/promo_video && npm i && node build.mjs`（`build/jimakuChan_v2_intro.mp4`）

## 開発者
- さぁたん（構想・助言）／ さよなりω・西村良太（実装，豊橋技術科学大学）
- ライセンス：LICENSE 参照
