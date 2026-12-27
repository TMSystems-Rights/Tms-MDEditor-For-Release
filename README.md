# TMS-MDEditor

Windows 11 向けの軽量 Markdown エディタ。C# / .NET 8 / WinForms + WebView2 + CodeMirror 6 で構築しています。

リポジトリ: [TMSystems-Rights/Tms-MDEditor-For-Release](https://github.com/TMSystems-Rights/Tms-MDEditor-For-Release)

最新リリース: [v1.19.3](https://github.com/TMSystems-Rights/Tms-MDEditor-For-Release/releases/tag/v1.19.3)

## 変更内容

### v1.19.3 の主な変更

- 列幅を調整した表に列を追加すると、追加した列が幅 0 になって見えなくなる不具合を直す。HTML / PDF 出力も同じ
- 表に追加した列が狭すぎて入力しづらかった点を直す。幅を指定していない列は、表を新規作成したときの「見出し 1」の列と同じ幅を下限にする。既存の表の短い列（「No」や「○」だけの列など）も、この幅まで広がる。罫線のドラッグで指定した幅は、下限より細くてもそのまま使う。PDF 出力と印刷には、この下限を付けない

### v1.19.2 の主な変更

- 見出しの折りたたみ状態を、見出しの位置ではなく、見出しのレベルと文言で保存する。見出しより前の本文をアプリの外（Obsidian など）で書き換えても、開き直したときに同じ見出しが折りたたまれる。見出しのレベルや文言を変えた見出しは折りたたまない
- 開いているノートが外部で変更されて再読込したとき、見出しの折りたたみがすべて展開されていた不具合を直す。再読込の前と同じ見出しを折りたたみ直す

### v1.19.1 の主な変更

- 折りたたまれたコールアウトを上下キーで越えるとき、隠れた本文の行数だけキーを押さないと進まなかった不具合を直す。見出し行だけの1行として扱い、1回で越える。`Shift` を押しながらの選択でも同じ

### v1.19.0 の主な変更

- 表の行ハイライトを追加する。本体行のどれかのセルに `<tms-mark-success />`（成功）、`<tms-mark-warn />`（注意）、`<tms-mark-error />`（エラー）、`<tms-mark-info />`（情報）を書くと、その行の背景と左端の線に色が付く。表示中は表の左にアイコン（✓ ⚠ × ⓘ）も出る。要素はセルには表示せず、セルを編集しているあいだだけ見える。HTML / PDF 出力にも反映する
- 書き方と CSS クラス名（`tms-highlight-row-success` など）は、Obsidian のプラグイン TMS TableRow Highlighter と同じにする
- 行ハイライトの色は CSS 変数 `--tms-mde-color-table-row-{success|warn|error|info}-{bg|accent}` で、CSS スニペットから変えられる。CSS スニペットのサンプル（`css_snipets_sample/sample.css`）の、使われていなかった行ハイライトの変数を外し、この変数を上書きする例に差し替え

### v1.18.2 の主な変更

- 表のセルの先頭か末尾に全角スペースがあると、そのセルの `<br>` の改行とインラインコードなどの装飾が効かず、記法がそのまま表示されていた不具合を直す。表示中と編集中のどちらも直る

### v1.18.1 の主な変更

- v1.17.0 から、`Ctrl+V` と右クリック「貼り付け」で、クリップボードの画像を貼り付けられなくなっていた不具合を直す。Web や Excel からコピーした表を Markdown の表にする貼り付けも、同じ不具合で動いていなかったので元に戻す
- v1.17.0 から、ライブプレビューでチェックボックスをクリックしてもソースへ反映されず、コールアウトの折りたたみボタンも効かなくなっていた不具合を直す

### v1.18.0 の主な変更

- Excel と同じく、`Ctrl+;` で現在の日付、`Ctrl+:` で現在の時刻をキャレット位置へ挿入する。本文のほか、編集中の表セルと検索欄にも入れられる。ショートカットは設定画面の「キーボード」で変えられる
- 日付と時刻の書式を、設定画面の「エディタ」で変えられるようにする。記号は Java の DateTimeFormatter と同じ（`yyyy`、`MM`、`dd`、`E`、`HH`、`hh`、`a`、`mm`、`ss`、`SSS` など）。`YYYY` と `DD` は `yyyy` と `dd` と同じに、`ddd` と `dddd` は曜日として扱う。既定は `YYYY年MM月DD日（EEEE）` と `HH時mm分`
- 設定画面で入力しているとき、まれにフォーカスが背面のノートへ移り、そこへ入力できてしまう不具合を直す。設定画面を開いているあいだは、背面のノートの入力、クリック、スクロール、メニューバー、ドラッグ＆ドロップを受け付けない

### v1.17.1 の主な変更

- 表をクリックして編集を始めたとき、行・列選択ヘッダーの分だけ表が右下へずれないようにする。列選択ヘッダーは表の上の行に、行選択ヘッダーは表の左の余白に重ねて出し、クリックしたセルがそのまま編集できる。文書の先頭にある表のように上や左に余地が無いときだけ、足りない分だけ表をずらす

### v1.17.0 の主な変更

- GFM 表の区切り行の寄せ（`---` と `:--` は左、`:--:` は中央、`--:` は右）を、ライブプレビューと HTML / PDF 出力に反映する。セルに個別の寄せ（`{align}`）があれば、そちらを優先する
- 右クリックと「テーブル → 列」メニューに、列を左詰め・中央揃え・右詰めを追加する。区切り行を書き換え、その列のセルの個別の寄せは外す。対象は、列選択があればその列、無ければ右クリックしたセル（選択範囲）がある列
- セル単位の寄せで区切り行と違う寄せを選ぶと、左詰めもセルへ記録する（右寄せの列で、そのセルだけ左へ戻せる）。区切り行と同じ寄せを選んだときは、セルの個別の寄せを外す
- 編集していない表で、マウスを乗せたセルを枠と薄い背景色で示す

### v1.16.1 の主な変更

- 選択中のタブを閉じたとき、そのペインで直前に選んでいたタブへ戻る。戻れるタブが無いときは、閉じたタブの1つ左のタブを選ぶ（これまでは常に左端のタブが選ばれ、タブが多いと左端までスクロールしていた）
- タブをドラッグで別のペインへ移したとき、移動元のペインでも同じ規則で次のタブを選ぶ
- 同じペインの中でタブをドラッグして並べ替えると、動かしたタブではなく左端のタブが選ばれ、そのタブのカーソル位置と表示モードが失われる不具合を修正

### v1.16.0 の主な変更

- Mermaid 図の描画を Mermaid.js から Pele（Obsidian 1.15 と同じ描画ライブラリ）へ切り替える。図はテーマの色とエディタのフォントで描かれ、ダークテーマでも色を反転せずに表示する
- 図をエディタの幅に合わせて縮め、縮んだ図は拡大縮小できるようにする（右上のボタン、Ctrl+ホイール、ドラッグで移動、ダブルクリックで拡大／元に戻す）
- 図の中のリンク（`click` 指定）は、http / https のものだけをクリックで外部ブラウザに開く
- 開始フェンスに `title:` を書いた Mermaid（例: ` ```mermaid title:"フロー図" `）が図にならず、コードのまま表示される不具合を修正。タイトルは図の上に見出しとして表示する
- HTML 出力・PDF 出力・印刷の図も Pele で描き、本文のフォントとテーマの色に合わせる
- 同梱しているサードパーティ製ソフトウェアのライセンス表示（`THIRD_PARTY_NOTICES.txt`）を、インストール先とポータブル版の `app` フォルダに含める
- CSS スニペットのサンプル（`css_snipets_sample/sample.css`）の Mermaid の節を、`--pele-*` 変数の例に差し替え
- Pele は Mermaid と配置の計算方法が異なるため、同じ図でもノードの位置や線の引き方が変わる。ラベルの `<br>`（改行）と `<b>`（太字）は使えるが、任意の HTML は使えない

### v1.15.1 の主な変更

- 開いているタブの背景をアクセント色で塗り、題名を太字にして、どのタブが選択中か分かるようにする
- タブへポインターを乗せたとき、非選択タブは薄いアクセント色、選択中タブは通常より濃い背景にする

### v1.15.0 の主な変更

- ライブプレビューで、フェンス付きコードブロックの開始フェンス行と終了フェンス行を、コード行より濃い背景と角丸で表示する（開始行は上側、終了行は下側の角を丸める）
- 開始フェンス行に、フェンスへ書いた言語名（`java` / `bash` / `text` など）を太字で表示する。キャレットを置くと ` ```java ` のソースに戻る
- 開始フェンスに `title:` を書くと、言語名の後ろにタイトルも表示する（例: ` ```java title:"クラスサンプル その２" ` → `java: クラスサンプル その２`）。クォート無しは空白までの語、ダブルクォートで囲むとその中身を表示する
- 開始行・終了行・言語名・タイトルにクラスと CSS 変数（`--tms-mde-color-code-fence-bg` / `--tms-mde-color-code-lang` / `--tms-mde-color-code-title` / `--tms-mde-code-fence-radius`）を付け、CSS スニペットで上書きできるようにする。開始行には言語名の `data-code-lang` 属性も付ける
- CSS スニペットのサンプル（`css_snipets_sample/sample.css`）に、フェンス行とラベルの指定例を追加

### v1.14.0 の主な変更

- 番号付きリストの番号を、階層ごとの採番ルールで表示する（既定は `1.` → `(1)` → `①` → `(ア)` → `(あ)` → `(A)` → `(a)` → `(i)`。第9階層以降は数字のまま）
- 採番ルールは設定画面の「リスト番号」で、第1〜第8階層ごとに文字種と囲みを選んで変えられる。変更は開いている全タブへすぐ反映する
- ファイルに書く番号は半角数字のまま。番号へキャレットを置くと数字に戻して編集できる。箇条書きの `•` とチェックボックスも、記号へキャレットを置いたときだけソースを表示する
- 兄弟の項目で番号の幅をそろえ、本文の開始位置を一列にする
- 引用とコールアウトの中のリストも、記号と番号を整形して表示する
- HTML 出力・PDF 出力・印刷にも同じ番号を書き出す
- タブでインデントしたリストで Enter を押すと、次の行のインデントがずれる不具合を修正
- 番号が 2 桁以上の項目の下へ Tab で入れた行が子の項目にならない不具合と、9 から 10 への繰り上がりで子の項目が外れる不具合を修正
- 前の項目と空行で離れたリストで Enter を押すと、余計な空行が入る不具合を修正

### v1.13.5 の主な変更

- ライブプレビューで折り返し表示が On のとき、箇条書き・番号付きリスト・タスクの折り返した行を、項目の本文の開始位置に揃える
- タブでインデントした項目も、クリックや入力で位置がずれない

### v1.13.4 の主な変更

- 空の表セルが潰れてクリックできないのを防ぐ
- セルの文字を消して Tab したとき、ブラウザが足す改行タグをソースへ残さない
- 表セルの Ctrl+Z で、取り消した文字があったセルへフォーカスを戻す
- 行・列の追加、削除、移動、結合、配置を、いま見えている表へ入れる
- 列を追加したとき、選択のハイライトが別の表の同じ列へ移らない

### v1.13.3 の主な変更

- 高さ制限のある表をスクロールしたあと、別の行へ移ってから表へ戻っても、スクロール位置を先頭へ戻さない
- ホイールとスクロールバーで動かした位置は、これまでどおりそのまま使う

### v1.13.2 の主な変更

- CSS スニペットで表の高さを制限したとき、はみ出した行が切れずに枠の中で縦スクロールできるようにする
- 高さ制限の無い表は、計測誤差で縦横のスクロールバーが連鎖しないよう、これまでどおり縦スクロールを出さない

### v1.13.1 の主な変更

- スクリーンショットなどのローカル画像を含むノートを、PDF としてエクスポートできるようにする
- 同じノートを、ファイルメニューの印刷からも出力できるようにする
- HTML ファイルとしてのエクスポートは、これまでどおり画像を埋め込んだ 1 ファイルのままとする

### v1.13.0 の主な変更

- トリプルクリックで論理行全体を選択し、キャレットをその行末に置く
- 選択範囲に行末の改行を含めず、コピーしても改行が貼り付けられないようにする

### v1.12.1 の主な変更

- 上部メニューへ「テーブル」を追加し、表の挿入と行・列・セル操作を選択状態に応じて実行できるようにする
- 複数セル選択後の右クリックおよびセル結合で、行・列選択ヘッダーの位置や選択状態が崩れる問題を修正する
- リサイズハンドルをクリックしただけで表レイアウトや見出しの折り返しが変化する問題を修正する
- 1列だけを変更した際に他列の見出しまで折り返される問題を修正し、内容が列幅を超えるセルだけを折り返す
- セル編集中も列幅・行高をドラッグでき、確定後に同じセルの編集状態とキャレットを維持する

### v1.12.0 の主な変更

- Markdownの見出し（h1～h6）ごとに本文を折りたたみ・展開し、その状態をファイル単位で保存できるようにする
- HTML出力でも見出しの折りたたみとアウトラインからの展開・移動に対応し、PDF・印刷では常に全文を出力する
- ライブプレビュー表の不要なスクロールバー、選択ヘッダーのずれ、クリック時の誤選択を修正する
- ライブプレビュー表の上下余白を約0.5行分へ縮小し、表末尾に重なる改行記号を非表示にする
- リポジトリ内テキストの改行ルールをCRLFへ統一する

### v1.11.2 の主な変更

- タブをドラッグして、並べ替え、ペイン分割、別ウィンドウへの移動を行えない問題を修正する
- タブバー内の挿入位置をマーカーで表示し、ドロップ位置へタブを移動できるようにする
- 最後のタブを別ウィンドウへ移動した際に、移動元へ無題タブが生成されてウィンドウが残る問題を修正する

### v1.11.1 の主な変更

- 表の行・列選択ヘッダーを右クリックした際に、選択状態が解除されて表操作メニューが表示されない問題を修正する

### v1.11.0 の主な変更

- HTML 出力のノート幅とテーブルの表示をアプリに合わせ、ウィンドウ幅に応じた表示と横スクロールに対応する
- Obsidian 保管庫を基準に、ノートからの相対画像パスを解決できるようにする
- アプリと HTML 出力のアウトライン幅をドラッグまたはキーボードで調整し、設定した幅を保持する
- ライブプレビュー上で表の新規作成と、複数行・複数列の追加、削除、移動を行えるようにする

### v1.10.0 の主な変更

- アプリのアウトラインを、キャレット位置に対応する見出しが常に見える位置へ自動スクロールする
- アクティブ見出しが折りたたまれている場合は祖先を自動展開し、表セルのクリックにもアウトラインを追従させる
- HTML 出力で本文のスクロール位置に合わせてアウトラインをハイライトし、対象見出しが常に見える位置へ自動スクロールする

### v1.9.1 の主な変更

- 表見出しの下に、データ行が隠れているあいだだけ線と影の仕切りを出す
- 仕切り表示で増えていた見出しのちらつきを抑える

### v1.9.0 の主な変更

- ライブプレビューの表で、縦スクロール中も見出し行を表示領域の上端に残す

### v1.8.3 の主な変更

- タブ復帰時とアプリ再起動時に、キャレット位置だけでなく画面上端の表示位置も正しく復元する

### v1.8.2 の主な変更

- 列幅を保存した表セルは、折り返し表示がオフでもその列幅の中で折り返す
- `[[パス|ラベル]]` と、表セル内の `[[パス\|ラベル]]` はラベルだけを表示する

### v1.8.1 の主な変更

- 長い表が編集領域の幅を超えるとき、表の中に横スクロールバーを出して見切れないようにする

### v1.8.0 の主な変更

- 文書末尾へのジャンプで、キャレットが意図した位置に残らない不具合を修正
- アウトラインの起動時表示を設定で選べるようにする
- ノートごとの表示位置を保持し、タブ復帰と再起動後も同じ画面とキャレットで開けるようにする

### v1.7.4 の主な変更

- ライブプレビューの空行の行頭で、日本語IMEの未確定文字が重複・誤確定する不具合を修正
- 見出しなどを含む文書で、空行が2行分の高さに見える不具合を修正

### v1.7.3 の主な変更

- CSS スニペットによる見出しなどの縦 margin を行位置計測へ反映し、行番号・クリック位置・キャレット移動のずれを修正
- 箇条書きを入力途中の単独 `-` / `- ` が前行を Setext 見出しとして表示し、キャレット位置が乱れる不具合を修正

### v1.7.2 の主な変更

- ライブプレビュー表で、右クリックの左詰め・中央揃え・右詰め・上詰め・上下中央・下詰めが即時反映される

### v1.7.1 の主な変更

- GFM 表の列幅・行高を `{colwidths}` / `{rowheights}` としてソースへ残す（罫線ドラッグ確定、HTML / PDF にも出す）
- 結合セルがあっても列ごとの縦罫線をドラッグできる。別の表の列幅は連動しない
- セル内 `Shift+Enter` の改行が見え、連続空行もソースを壊さない
- `Tab` 移動で移動元が選択色のまま残らない
- セル内改行があるとき、上下キーは同じ桁の行間へキャレットを移す
- 上下キーの移動先が結合セルなら、その結合セルへ入る
- セル結合はプレビューへ即時反映し、解除で `{colspan}` / `{rowspan}` を消す

### v1.7.0 の主な変更

- GFM 表でセルごとに横位置・縦位置を変えられる（`{align}` / `{valign}`。右クリックと Excel / Web 貼り付け）
- HTML / PDF 出力で、ソースの空行を行数どおり残す
- HTML 出力のアウトラインを、左右どちらの配置でも端へ隠せる

### v1.6.0 の主な変更

- GFM 表で `{colspan}` / `{rowspan}` によるセル結合を表示・編集できる（ライブプレビューの矩形選択と右クリック、Excel / Web 貼り付け）
- フェンス無しの HTML 表をライブプレビューと HTML / PDF エクスポートで描画する

### v1.5.0 の主な変更

- Excel でセルコピーした内容が画像として貼り付けられる不具合を修正する（HTML 表 / TSV は GFM 表として貼り付ける）
- ライブプレビューの表で、罫線ドラッグにより列幅・行高を調整できる（表示のみ。Markdown には書かない）
- 表セル内の画像をドラッグでリサイズし、`\|幅` をソースへ残す

### v1.4.1 の主な変更

- 上書き保存を外部削除と誤検知しないようにする

### v1.4.0 の主な変更

- クリップボードの画像をファイル保存し、絶対パスの `![[ ]]` として貼り付ける
- ライブプレビューの画像をドラッグでリサイズする（Obsidian 互換の `|幅`）
- 画像の枠線とホバー強調を設定できる

### v1.3.2 の主な変更

- すでに開いているタブでも、最近使ったファイル・タブ切替・`Ctrl+Tab` で表示したファイルを MRU の先頭へ移す

### v1.3.1 の主な変更

- ポータブル ZIP の既定アプリ表示名を `TMS-MDEditor.portable` にする（インストーラ版は `TMS-MDEditor`）
- ポータブル ZIP でファイルをダブルクリックしたときに、そのファイルを開く

### v1.3.0 の主な変更

- タブバーの空白をダブルクリックすると無題の新規タブを開く（サクラエディタ準拠）

### v1.2.0 の主な変更

- 設定 > 外観にコードブロックフォントを追加（フェンス付きコードブロック・インラインコード、HTML / PDF エクスポート）

### v1.1.0 の主な変更

- インストール不要のポータブル ZIP 版
- 開発ポータル URL を環境変数 `TMS_PORTAL_DEVELOPMENT_URL` へ移し、ソースから開発用ホスト名を外す

### v1.0.0 の主な機能

- ソースモードと Obsidian 準拠のライブプレビュー
- タブ、再帰的なペイン分割、ウィンドウ間移動
- アウトライン（見出し一覧、左右配置、ツリー開閉）
- カスタム装飾ルールと CSS スニペット
- HTML / PDF エクスポートと印刷
- `.md` / `.mdc` のファイル関連付け
- GitHub Releases からの自動更新（公開リポジトリのためトークン不要）

## 必要条件

- Windows 11（64bit）
- 開発時: .NET 8 SDK、Node.js 20 以上、Inno Setup 6（インストーラ生成時）

## セットアップ

```powershell
npm install
npm install --prefix src/web
```

## 開発起動

```powershell
pwsh scripts/build-all.ps1
dotnet run --project src/TmsMdEditor/TmsMdEditor.csproj

# 別プロセス起動（ターミナルを占有しない）
pwsh scripts/run-app.ps1
pwsh scripts/run-app.ps1 -Build

# 起動引数でファイルを開く
dotnet run --project src/TmsMdEditor/TmsMdEditor.csproj -- "C:\path\to\file.md"
```

開発時の設定は `%APPDATA%\tms-mdeditor-dev\` に保存されます（インストール版とは別です）。

## ビルド

Web 層と C# をまとめてビルドします。

```powershell
pwsh scripts/build-all.ps1
pwsh scripts/build-all.ps1 -Configuration Release
```

## Lint

```powershell
npm run lint
npm run lint:fix
```

`npm run lint` は ESLint を実行する。HTML と CSS の整形は、エディタの Format on Save に任せる。HTML は Prettier、CSS は VS Code の CSS フォーマッタ。

## テスト

```powershell
npm run test
```

C#（xUnit）と Web 層（Vitest）を実行します。

## 配布パッケージ作成（Windows インストーラ / ポータブル ZIP）

```powershell
pwsh scripts/dist.ps1
```

既存の publish 成果物は自動削除しません。再実行時は別の `-PublishDir` を指定してください。

出力先:

- インストーラ: `dist/TMS-MDEditor-<version>-setup.exe`
- ポータブル ZIP: `dist/TMS-MDEditor-<version>-portable-x64.zip`
- ZIP の SHA-256: `dist/TMS-MDEditor-<version>-portable-x64.zip.sha256`

`scripts/dist.ps1` は Release ビルド、`win-x64` self-contained + ReadyToRun publish、Inno Setup によるインストーラ生成、続けて `scripts/package-portable.ps1` によるポータブル ZIP 生成を一括実行します。publish 済みなら ZIP だけ作り直せます。

```powershell
pwsh scripts/package-portable.ps1
```

ポータブル ZIP は親フォルダ `TMS-MDEditor/` 直下に起動用 `TmsMdEditor.exe` と `README-PORTABLE.txt` を置き、本体（`app/TmsMdEditor.exe` と `portable-mode.json`）は `app/` に入れます。`app/portable-mode.json` を削除するとインストーラ版として `%APPDATA%` へ書き込みます。

### リリース手順

GitHub Release 公開は、必ず **コミットと push の後**に実行します。

AI（Cursor 等）がリリース作業を行う場合は、`.cursor/rules/release_workflow.mdc` も必ず参照すること。

#### バージョンアップして配布する場合（必須順序）

1. `Directory.Build.props` の `<Version>` を更新する
2. 動作確認する
3. `pwsh scripts/build-all.ps1 -Configuration Release` / `npm run lint` / `npm run test` で検証する
4. テスト・動作確認で起動した `TmsMdEditor.exe` が残っていないことを確認する
5. 変更を **git commit** する（バージョン更新を含むすべての変更）
6. **git push origin main** する
7. `git status` が clean で、`HEAD` と `origin/main` が一致していることを確認する
8. **`pwsh scripts/dist.ps1`** でインストーラとポータブル ZIP を生成する
9. GitHub Release にインストーラとポータブル ZIP（および ZIP の SHA-256）を公開する
10. `scripts/verify-release-tag.ps1` でタグ一致を確認する

> **重要**: `scripts/dist.ps1` は **commit と push の後**に実行すること。未コミットの作業ツリーからビルドすると、インストーラは新内容でも Git タグが古いコミットを指し、ソースと Release の対応がずれる。

#### dist 前の確認

- `git status` が clean（未コミットの version 変更がない）
- `git rev-parse HEAD` と `git rev-parse origin/main` が一致している
- テスト・動作確認で起動した `TmsMdEditor.exe` が残っていない
- **コミット済み**の `Directory.Build.props` の `<Version>` が今回のリリース番号と一致している

#### テスト後のプロセス終了確認

```powershell
Get-Process -Name TmsMdEditor -ErrorAction SilentlyContinue
```

結果が出た場合は、まず該当ウィンドウを閉じます。閉じられない場合のみ、対象 PID を確認してから `Stop-Process -Id <PID>` で終了します。

#### GitHub Release 公開

`gh` で Release に成果物をアップロードします。公開リポジトリでは自動更新用の GitHub Release 取得にトークンは不要です。

通常時は OS 環境変数 `GH_TOKEN` を設定しません。Release 作成・asset アップロードには読み書き用の `GITHUB_RELEASE_TOKEN` を使用し、Release 操作中だけ `GH_TOKEN` に割り当て、処理後は必ず元の値へ復元します（元々未設定なら削除します）。

```powershell
$props = [xml](Get-Content Directory.Build.props)
$version = $props.Project.PropertyGroup.Version
$tag = "v$version"
$repo = "TMSystems-Rights/Tms-MDEditor-For-Release"
$installer = "dist\TMS-MDEditor-$version-setup.exe"
$portable = "dist\TMS-MDEditor-$version-portable-x64.zip"
$portableHashFile = "$portable.sha256"
$target = git rev-parse HEAD
$originalGhToken = $env:GH_TOKEN
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash.ToLowerInvariant()
$portableHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $portable).Hash.ToLowerInvariant()
# Release ノート。ハッシュを囲む ` はシングルクォートの中に書く。ダブルクォートの中では PowerShell のエスケープ文字になり、行の間の改行が入らない
$notes = "TMS-MDEditor $tag`n`n" + 'Installer SHA-256: `' + $hash + '`' + "`n" + 'Portable ZIP SHA-256: `' + $portableHash + '`'

try {
	if ([string]::IsNullOrWhiteSpace($env:GITHUB_RELEASE_TOKEN)) {
		throw "GITHUB_RELEASE_TOKEN が設定されていません。"
	}

	$env:GH_TOKEN = $env:GITHUB_RELEASE_TOKEN
	gh auth status --hostname github.com
	if ($LASTEXITCODE -ne 0) { throw "GitHub CLI の認証確認に失敗しました。" }

	gh release view $tag --repo $repo *> $null
	if ($LASTEXITCODE -eq 0) {
		gh release upload $tag $installer $portable $portableHashFile --repo $repo --clobber
	} else {
		gh release create $tag $installer $portable $portableHashFile `
			--repo $repo `
			--target $target `
			--title $tag `
			--notes $notes
	}
	if ($LASTEXITCODE -ne 0) { throw "GitHub Release の作成または更新に失敗しました。" }

	gh release view $tag --repo $repo --json assets,url,tagName
} finally {
	if ($null -eq $originalGhToken) {
		Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue
	} else {
		$env:GH_TOKEN = $originalGhToken
	}
}
```

#### 公開後の確認（必須）

```powershell
git fetch origin tag v<version>
pwsh -NoProfile -File scripts/verify-release-tag.ps1
```

#### バージョンを上げない軽微な修正

README 等の変更で、既存ユーザーに新インストーラを配布する必要がない場合は Release 公開は不要です。**git commit → git push** だけでよい。

### 自動更新

インストーラ版は起動時に公開 GitHub Releases を確認し、新しい版があれば Toast で通知します。メニュー「ヘルプ > 更新を確認」から手動確認もできます。公開リポジトリのため、利用者が `GH_TOKEN` を設定する必要はありません。
ダウンロード後、「今すぐ更新」を選ぶとアプリを終了してインストーラを起動します。サイレントインストールは行いません。
ポータブル ZIP 版はインストーラをダウンロードしません。新しい版があれば公式ページへ案内します。更新はアプリを終了し、新しい ZIP を別フォルダへ展開して、旧版の `data` をコピーします。

### インストーラの仕様

| 項目           | 内容                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------- |
| 形式           | Inno Setup（`.exe`）                                                                               |
| インストール先 | 現在ユーザー: `%LOCALAPPDATA%\Programs\TMS-MDEditor` / 全ユーザー: `C:\Program Files\TMS-MDEditor` |
| ショートカット | スタートメニュー（常時）、デスクトップ（既定 ON）                                                  |
| 関連付け       | `.md` / `.mdc` を個別に選択可能（既定 ON）                                                         |
| 対象           | Windows 11 64bit                                                                                   |

インストール後、データは `%APPDATA%\tms-mdeditor\` に保存されます（開発版の `tms-mdeditor-dev` とは別です）。初回インストールではデータ保存先を指定でき、未指定時の既定値は `%APPDATA%\tms-mdeditor\data` です。

### ポータブル ZIP の仕様

| 項目     | 内容                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------- |
| 判定     | `app\TmsMdEditor.exe` と同じフォルダの `portable-mode.json`（削除禁止）                                     |
| 起動     | 展開フォルダ直下の `TmsMdEditor.exe`（起動用 stub。本体は `app\TmsMdEditor.exe`。起動引数は本体へ転送する） |
| 表示名   | Windows の既定アプリ表示は `TMS-MDEditor.portable`（インストーラ版は `TMS-MDEditor`）                       |
| 保存先   | `<exeDir>\data`（通常は `app\data`。`%APPDATA%` へは書かない）                                              |
| 更新     | 公式ページへ誘導。自動ダウンロードしない                                                                    |
| 関連付け | 登録しない。手動で既定アプリにする場合は直下の `TmsMdEditor.exe` を選ぶ                                     |

`portable-mode.json` を削除するとインストーラ版として `%APPDATA%\tms-mdeditor` へ書きます。

## プロジェクト構成

```text
src/TmsMdEditor/                   … C# シェル（WinForms + WebView2）
src/TmsMdEditor.PortableLauncher/  … ポータブル ZIP 直下の起動用 stub
src/web/                           … Web 層（TypeScript + Vite）
tests/             … xUnit
scripts/           … ビルド・検証スクリプト
installer/         … Inno Setup スクリプト
css_snipets_sample/                … CSSスニペットの参考例（アプリ本体には同梱しません）
```

CSSスニペットの書き方の例は `css_snipets_sample/sample.css` を参照してください。`dataDir` の `snippets` フォルダへコピーし、設定画面で有効にして再読み込みします。

## データ保存先

| 種別                 | パス                                     |
| -------------------- | ---------------------------------------- |
| ブートストラップ設定 | `%APPDATA%\tms-mdeditor\app-config.json` |
| 実データ             | `<dataDir>\config.json` など             |
| ログ                 | `%APPDATA%\tms-mdeditor\logs\`           |

開発時は `%APPDATA%\tms-mdeditor-dev\` を使用します。既定の `dataDir` は `userData\data` です。ポータブル版は `<exeDir>\data` に平坦化し、ログと WebView2 もその配下へ置きます。

## 仕様書

`設計ドキュメント/0050_Windowsデスクトップアプリ/030_マークダウンエディタ（TMS-MDEditor）/020_仕様書/マークダウンエディタ（TMS-MDEditor）仕様書.md`

## ライセンス

UNLICENSED（現時点では利用許諾なし）

このリポジトリのソースコードには、現時点でオープンソースライセンスを付与していません。

### 同梱しているサードパーティ製ソフトウェア

配布物には、.NET ランタイム、WebView2 SDK、CodeMirror、Pele（Mermaid 図の描画）などのサードパーティ製ソフトウェアを同梱しています。各ソフトウェアの著作権表示とライセンス条件は、インストール先（ポータブル版は `app` フォルダ）の `THIRD_PARTY_NOTICES.txt` に掲載しています。

`THIRD_PARTY_NOTICES.txt` は `scripts/dist.ps1` が発行時に自動で作成します。

- npm パッケージ: `src/web/buildTools/thirdPartyNotices.ts`（Vite プラグイン）が、本番バンドルへ実際に入ったパッケージのライセンス文を `webdist/THIRD_PARTY_NOTICES.txt` に書き出す
- .NET ランタイムと NuGet パッケージ: `scripts/generate-third-party-notices.mjs` が、発行先の `TmsMdEditor.deps.json` と NuGet キャッシュからライセンス文を集め、npm の分と合わせて発行先の直下に書き出す

依存パッケージを追加・更新した場合も、手作業での追記は不要です。
