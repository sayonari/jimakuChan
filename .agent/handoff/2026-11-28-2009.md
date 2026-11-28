# HANDOFF - 2026-11-27

## やったこと（2026-11-27）
1. v2：逐次翻訳（話している途中から翻訳を出す）を追加．翻訳カードのチェック（既定オフ）＋更新間隔（既定 1000ms）．先生の実機確認 OK → push febb563（Ver 2026.11.27 20:03）・Pages 反映済
   - 途中結果を訳して翻訳行に途中結果として表示 → 確定で全文を訳し直す／同時に 1 本・最新だけ・かかった時間だけ休む／翻訳 1〜3 はそろって更新／Chrome 内蔵翻訳のときだけ（GAS は確定後のみ）
   - OBS への途中結果の間引きを行ごとに変更（showLine）
   - 回帰テスト v2/tools/promo_video/test_live_trans.mjs（翻訳はモック）ALL PASS
2. 紹介動画（31.5 秒・音なし）を作成 → 先生が X に投稿済み．.output/2026-11-27_逐次翻訳_紹介.mp4
   - 収録 v2/tools/promo_video/capture_live.mjs（**未コミット**）．認識は fake_sr，翻訳は実機 Chrome の内蔵翻訳で全ての途中の文を訳した結果（build/live/dict.json）を再生
   - 実機の翻訳結果は，Chrome 拡張でページ内 JS を実行 → 127.0.0.1 の一時受け口（build/live/recv.py）へ POST して取得
   - 表示モードに入るのは #btnDisplayMode，戻るのは Esc（ボタンは入る専用）
3. 逐次翻訳の既定をオンに変更（先生指示）→ push 84bee53（Ver 2026.11.27 20:17）・Pages 反映済
   - presets.js：DEFAULTS.transLive=true ＋ defaultsRev 3（保存済みの transLive:false を一度だけ true にそろえる．その後に利用者がオフにした分は尊重）
   - テスト：test_live_trans.mjs（既定オンに合わせて修正）・test_live_default.mjs（新規・既存・オフ後の再読み込み）ALL PASS
   - push 後の Pages 反映待ちは約 1 分．先生は急いでいたので，push 完了をまず伝えてから反映確認する
4. 未実施：README・「困ったときは」への追記（既定オンである旨も），OBS 実機での見え方の確認

---
（以下は 2026-10-14 の引き継ぎ．「次にやること」「注意」は引き続き有効）

# HANDOFF - 2026-10-14

## やったこと
1. v2：音声入力に「Chrome のタブの音声」を追加（getDisplayMedia・ジュノーンさん方式）．欄名を「音声入力」に，ライン入力も選べる旨の案内．push 31d069b（Ver 2026.10.14 19:09）・Pages 反映済
   - 設定変更での再起動はタブを使い回す／取れない・キャンセル・音声なし・共有停止は既定マイクに切り替えず止めて案内／タブ中は Issue #14 の自動切替を無効
   - 回帰テスト v2/tools/promo_video/test_tab_audio.mjs（getDisplayMedia はモック）ALL PASS．**実機の共有画面での確認はまだ**（先生は push を許可）
2. v1：伏字を v2 filter.js と同じ判定に（main.html の maskBadWords）．GoodList 復元の大小文字化け・404 本文の誤読込も解消．push 3b5caa8
3. 「困ったときは」（sayonari_web刷新 tips.html）に2項目追加・アップロード済
4. 返信：しゅりみんさん（先生送信済・確認済）／鬼灯ルルさん（先生送信済．ja 翻訳モデルの取得・読込不良が本命）
5. 宣伝 PV「神託」（51 秒）を作成 → 先生が X に投稿済み．.output/2026-10-14_jimakuChan_v2_divine.mp4・文案 .output/2026-10-14_神託PVとX文案.html
   - BGM：Suno「字幕ちゃん 神託」3:05 を WAV 取得（build/suno_shintaku.wav，9.5 秒目から）．Suno のダウンロード枠を 1 回使用（残 10）
   - 声：Gemini TTS Gacrux（tts_gemini.py，キーは FIT動画/.env）．効果音はオルガン・コーラス・ウィンドベル（鐘・ハープは不可）
   - 再生成：node build_divine.mjs --narr=gem --bgm=build/suno_shintaku.wav --bgmStart=9.5（--remix で音だけ）

## 次にやること
1. 先生の実機確認：タブ音声（字幕・翻訳／言語変更で選び直さない／共有停止）・v1 の伏字
2. Danny さんへの返信（英語文案 = .output/2026-10-14_タブ音声_v1伏字_返信文案.html）
3. 鬼灯ルルさんの結果待ち（chrome://on-device-translation-internals の表記は未確認）
4. 残：X 文案の Ver 差し替え，ジュノーンさんへのお礼（タブ音声も告知），ミュート操作の改善，test_ui.mjs のクラッシュ

## 注意
- **PV ツール（v2/tools/promo_video/ の build_divine.mjs・capture_divine.mjs・sfx_divine.py・video_divine.html・tts_gemini.py）は未コミット**（コミット可否を先生に未確認）
- Suno の作成フォームに，私の誤操作で曲参照（オーディオの影響 25%）が付いた状態が残っている可能性あり．次に Suno を使うとき確認
- getDisplayMedia はユーザー操作直後でないと使えない：自動開始時は「『開始』を押してタブを選んで」を出す仕様
