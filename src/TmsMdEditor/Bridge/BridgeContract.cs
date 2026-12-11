// ==============================================
// Web 層と文字列を揃えたブリッジ名を固定する
// ==============================================

// メソッド名、イベント名、JSON のプロパティ名は Web 層の bridge.ts と同一の文字列にする
// 片方だけ変えると要求は未対応になり、通知も届かなくなる

namespace TmsMdEditor.Bridge;

/// <summary>
/// Web 層から呼び出せるブリッジメソッド名
/// src/web/src/bridge.ts の BRIDGE_METHOD と同じ値を定義する
/// </summary>
internal static class BridgeMethod
{
	/// <summary>Web 層とネイティブ層の疎通を確認し、応答時刻とメッセージを返す</summary>
	public const string PING = "ping";

	/// <summary>Web 層で発生したログをネイティブ側のログへ転送する</summary>
	public const string LOG_WRITE = "log:write";

	/// <summary>現在の設定、データ保存先、および動作環境を取得する</summary>
	public const string CONFIG_GET = "config:get";
	/// <summary>指定された設定項目またはカスタム装飾を更新する</summary>
	public const string CONFIG_UPDATE = "config:update";

	/// <summary>指定された設定項目を既定値へ戻す</summary>
	public const string CONFIG_RESET_ITEM = "config:resetItem";

	/// <summary>データ保存先を除く設定全体を既定値へ戻す</summary>
	public const string CONFIG_RESET_ALL = "config:resetAll";

	/// <summary>現在および既定のデータ保存先情報を取得する</summary>
	public const string CONFIG_GET_DATA_DIR = "config:getDataDir";

	/// <summary>データ保存先を変更し、既存データを新しい保存先へ移行する</summary>
	public const string CONFIG_CHANGE_DATA_DIR = "config:changeDataDir";

	/// <summary>CSS スニペットの配置場所と有効化状態を取得する</summary>
	public const string CSS_SNIPPETS_LIST = "cssSnippets:list";

	/// <summary>CSS スニペットの保存フォルダーをエクスプローラーで開く</summary>
	public const string CSS_SNIPPETS_OPEN_FOLDER = "cssSnippets:openFolder";

	/// <summary>指定されたパスのテキストファイルを自動判定した文字コードで開く</summary>
	public const string FILE_OPEN = "file:open";

	/// <summary>指定されたパスのテキストファイルを明示された文字コードで開く</summary>
	public const string FILE_OPEN_WITH_ENCODING = "file:openWithEncoding";

	/// <summary>ファイル選択ダイアログを表示し、選択されたテキストファイルを開く</summary>
	public const string FILE_OPEN_DIALOG = "file:openDialog";

	/// <summary>テキストを指定されたパス、文字コード、および改行設定で保存する</summary>
	public const string FILE_SAVE = "file:save";

	/// <summary>名前を付けて保存ダイアログを表示し、選択された保存先を返す</summary>
	public const string FILE_SAVE_AS_DIALOG = "file:saveAsDialog";

	/// <summary>HTML または PDF のエクスポート先を選択するダイアログを表示する</summary>
	public const string FILE_EXPORT_DIALOG = "file:exportDialog";

	/// <summary>生成済みテキストを UTF-8 のファイルとして書き込む</summary>
	public const string FILE_WRITE_UTF8 = "file:writeUtf8";

	/// <summary>ローカルまたは埋め込み画像を読み込み、Data URL として返す</summary>
	public const string FILE_READ_IMAGE_AS_DATA_URL = "file:readImageAsDataUrl";

	/// <summary>ローカルまたは埋め込み画像の絶対パスを解決する。バイトは返さない</summary>
	public const string FILE_RESOLVE_LOCAL_IMAGE = "file:resolveLocalImage";

	/// <summary>WebView2 の追加オブジェクトとして渡されたドロップファイルを受け取る</summary>
	public const string FILE_DROP = "file:drop";

	/// <summary>生成済み HTML を指定された PDF ファイルへ印刷する</summary>
	public const string EXPORT_PRINT_TO_PDF = "export:printToPdf";

	/// <summary>生成済み HTML を対象に Windows の印刷画面を表示する</summary>
	public const string EXPORT_SHOW_PRINT_UI = "export:showPrintUI";

	/// <summary>最近使用したファイルの一覧を取得する</summary>
	public const string RECENT_LIST = "recent:list";

	/// <summary>指定されたファイルを最近使用したファイルへ追加する</summary>
	public const string RECENT_ADD = "recent:add";

	/// <summary>指定されたファイルを最近使用したファイルから削除する</summary>
	public const string RECENT_REMOVE = "recent:remove";

	/// <summary>ネイティブウィンドウのタイトルを現在のタブ情報に合わせて更新する</summary>
	public const string WINDOW_SET_TITLE = "window:setTitle";

	/// <summary>指定されたタブを別のネイティブウィンドウへ分離する</summary>
	public const string WINDOW_DETACH_TAB = "window:detachTab";

	/// <summary>指定されたファイルをエクスプローラー上で選択表示する</summary>
	public const string SHELL_SHOW_IN_FOLDER = "shell:showInFolder";

	/// <summary>指定された URL を設定済みの外部ブラウザーで開く</summary>
	public const string SHELL_OPEN_EXTERNAL = "shell:openExternal";

	/// <summary>フォルダー選択ダイアログを表示し、選択されたパスを返す</summary>
	public const string SHELL_PICK_FOLDER = "shell:pickFolder";

	/// <summary>未保存タブの確認結果を報告し、ネイティブウィンドウを閉じてよいか通知する</summary>
	public const string APP_REPORT_CLOSE_READY = "app:reportCloseReady";

	/// <summary>開いているタブとペイン構成を次回起動時の復元用に保存する</summary>
	public const string SESSION_SAVE = "session:save";

	/// <summary>ノートごとのカーソル位置とスクロール位置を保存する</summary>
	public const string NOTE_VIEW_POSITIONS_SAVE = "noteViewPositions:save";

	/// <summary>ネイティブ側で開いているメニューを閉じる</summary>
	public const string UI_DISMISS_MENUS = "ui:dismissMenus";

	/// <summary>Web側の選択状態をネイティブのテーブルメニューへ反映する</summary>
	public const string UI_UPDATE_TABLE_MENU_STATE = "ui:updateTableMenuState";

	/// <summary>Web 側のモーダル画面を開いているあいだ、ネイティブのメニューバーを無効にし、閉じたら戻す</summary>
	public const string UI_SET_SHELL_MENU_ENABLED = "ui:setShellMenuEnabled";

	/// <summary>クリップボードからプレーンテキストを読み取る</summary>
	public const string CLIPBOARD_READ_TEXT = "clipboard:readText";

	/// <summary>指定されたテキストをクリップボードへ書き込む</summary>
	public const string CLIPBOARD_WRITE_TEXT = "clipboard:writeText";

	/// <summary>クリップボード内容を判定し、エディタへ挿入する Markdown に変換する</summary>
	public const string CLIPBOARD_PASTE_FOR_EDITOR = "clipboard:pasteForEditor";

	/// <summary>利用可能な新しいリリースがあるか確認する</summary>
	public const string UPDATE_CHECK = "update:check";

	/// <summary>確認済みリリースのインストーラーを検証しながらダウンロードする</summary>
	public const string UPDATE_DOWNLOAD = "update:download";

	/// <summary>進行中の更新インストーラーのダウンロードを中止する</summary>
	public const string UPDATE_CANCEL_DOWNLOAD = "update:cancelDownload";

	/// <summary>指定された更新バージョンを以後の自動通知対象から除外する</summary>
	public const string UPDATE_SKIP_VERSION = "update:skipVersion";

	/// <summary>アプリ終了後にダウンロード済みインストーラーを起動する</summary>
	public const string UPDATE_APPLY_NOW = "update:applyNow";

	/// <summary>ポータブル版などが更新を取得するための公式ページを開く</summary>
	public const string UPDATE_OPEN_OFFICIAL_PAGE = "update:openOfficialPage";
}

/// <summary>
/// C# 層から Web 層へ通知するブリッジイベント名
/// src/web/src/bridge.ts の BRIDGE_EVENT と同じ値を定義する
/// </summary>
internal static class BridgeEventName
{
	/// <summary>Web 層の初期化に必要な設定、起動引数、および復元情報を通知する</summary>
	public const string APP_READY = "app:ready";

	/// <summary>起動後に追加で受け取ったファイルを開くよう Web 層へ通知する</summary>
	public const string APP_OPEN_FILES = "app:openFiles";

	/// <summary>ウィンドウを閉じる前に、未保存タブの確認を Web 層へ要求する</summary>
	public const string APP_QUERY_CLOSE = "app:queryClose";

	/// <summary>監視中のファイルが外部で変更、削除、または改名されたことを通知する</summary>
	public const string APP_EXTERNAL_FILE_CHANGED = "app:externalFileChanged";

	/// <summary>別ウィンドウから移動されたタブとドロップ位置を通知する</summary>
	public const string APP_RECEIVE_DETACHED_TAB = "app:receiveDetachedTab";

	/// <summary>ネイティブメニューの操作開始時に Web 側のコンテキストメニューを閉じるよう通知する</summary>
	public const string UI_DISMISS_CONTEXT_MENUS = "ui:dismissContextMenus";

	/// <summary>新しい無題タブを作成するよう通知する</summary>
	public const string MENU_NEW_FILE = "menu:newFile";

	/// <summary>ファイルを開くダイアログを表示するよう通知する</summary>
	public const string MENU_OPEN_FILE = "menu:openFile";

	/// <summary>現在のタブを上書き保存するよう通知する</summary>
	public const string MENU_SAVE = "menu:save";

	/// <summary>現在のタブを名前を付けて保存するよう通知する</summary>
	public const string MENU_SAVE_AS = "menu:saveAs";

	/// <summary>現在のタブを HTML としてエクスポートするよう通知する</summary>
	public const string MENU_EXPORT_HTML = "menu:exportHtml";

	/// <summary>現在のタブを PDF としてエクスポートするよう通知する</summary>
	public const string MENU_EXPORT_PDF = "menu:exportPdf";

	/// <summary>現在のタブの印刷画面を表示するよう通知する</summary>
	public const string MENU_PRINT = "menu:print";

	/// <summary>上部テーブルメニューで選択された操作をWeb側へ通知する</summary>
	public const string MENU_TABLE_ACTION = "menu:tableAction";

	/// <summary>現在のファイルを選択した文字コードで再読み込みするよう通知する</summary>
	public const string MENU_RELOAD_WITH_ENCODING = "menu:reloadWithEncoding";

	/// <summary>現在のエディタで検索パネルを開くよう通知する</summary>
	public const string MENU_FIND = "menu:find";

	/// <summary>現在のエディタで置換パネルを開くよう通知する</summary>
	public const string MENU_REPLACE = "menu:replace";

	/// <summary>現在の検索条件に一致する次の位置へ移動するよう通知する</summary>
	public const string MENU_FIND_NEXT = "menu:findNext";

	/// <summary>現在の検索条件に一致する前の位置へ移動するよう通知する</summary>
	public const string MENU_FIND_PREVIOUS = "menu:findPrevious";

	/// <summary>現在のタブのソース表示とライブプレビューを切り替えるよう通知する</summary>
	public const string MENU_TOGGLE_VIEW_MODE = "menu:toggleViewMode";

	/// <summary>アウトラインの表示と非表示を切り替えるよう通知する</summary>
	public const string MENU_TOGGLE_OUTLINE = "menu:toggleOutline";

	/// <summary>現在の文書にある見出しをすべて折りたたむよう通知する</summary>
	public const string MENU_COLLAPSE_ALL_HEADINGS = "menu:collapseAllHeadings";

	/// <summary>現在の文書にある見出しをすべて展開するよう通知する</summary>
	public const string MENU_EXPAND_ALL_HEADINGS = "menu:expandAllHeadings";

	/// <summary>現在のペインを上下に分割するよう通知する</summary>
	public const string MENU_SPLIT_HORIZONTAL = "menu:splitHorizontal";

	/// <summary>現在のペインを左右に分割するよう通知する</summary>
	public const string MENU_SPLIT_VERTICAL = "menu:splitVertical";

	/// <summary>現在の分割ペインを一つに戻すよう通知する</summary>
	public const string MENU_UNSPLIT = "menu:unsplit";

	/// <summary>設定画面を開くよう通知する</summary>
	public const string MENU_OPEN_SETTINGS = "menu:openSettings";

	/// <summary>CSS スニペットをディスクから再読み込みするよう通知する</summary>
	public const string MENU_RELOAD_CSS_SNIPPETS = "menu:reloadCssSnippets";

	/// <summary>CSS スニペットの保存フォルダーを開くよう通知する</summary>
	public const string MENU_OPEN_SNIPPETS_FOLDER = "menu:openSnippetsFolder";

	/// <summary>利用可能な更新を手動で確認するよう通知する</summary>
	public const string MENU_CHECK_FOR_UPDATES = "menu:checkForUpdates";

	/// <summary>起動時の確認で新しいリリースが見つかったことを通知する</summary>
	public const string UPDATE_AVAILABLE = "update:available";

	/// <summary>更新インストーラーのダウンロード済み割合を通知する</summary>
	public const string UPDATE_DOWNLOAD_PROGRESS = "update:downloadProgress";

	/// <summary>更新インストーラーのダウンロードと検証が完了したことを通知する</summary>
	public const string UPDATE_DOWNLOAD_COMPLETED = "update:downloadCompleted";

	/// <summary>バックグラウンド更新処理で発生したエラーを通知する</summary>
	public const string UPDATE_ERROR = "update:error";
}

/// <summary>ブリッジ要求で参照する JSON プロパティ名</summary>
internal static class BridgeProperty
{
	/// <summary>要求と応答を対応付ける一意な要求 ID</summary>
	public const string ID = "id";

	/// <summary>ブリッジルーターが実行するメソッド名</summary>
	public const string METHOD = "method";

	/// <summary>ブリッジメソッドへ渡すパラメーターオブジェクト</summary>
	public const string PARAMS = "params";

	/// <summary>印刷またはエクスポート対象となる完成済み HTML</summary>
	public const string HTML = "html";

	/// <summary>PDF と印刷で一時フォルダへコピーするローカル画像の配列</summary>
	public const string MEDIA = "media";

	/// <summary>一時フォルダへ置く画像のファイル名。ディレクトリは含まない</summary>
	public const string NAME = "name";

	/// <summary>コピー元のローカル画像の絶対パス</summary>
	public const string SOURCE_PATH = "sourcePath";

	/// <summary>読み込み、保存、またはシェル操作の対象となるファイルパス</summary>
	public const string FILE_PATH = "filePath";

	/// <summary>ログ、エラー、または疎通確認で受け渡すメッセージ</summary>
	public const string MESSAGE = "message";

	/// <summary>Web 層から転送するログの重大度</summary>
	public const string LEVEL = "level";

	/// <summary>転送ログを発生させた機能またはコンポーネント名</summary>
	public const string SOURCE = "source";

	/// <summary>未保存タブの確認後にウィンドウを閉じてよいかを示す値</summary>
	public const string ALLOW_CLOSE = "allowClose";

	/// <summary>ネイティブのメニューバーを使えるようにするかを示す値</summary>
	public const string ENABLED = "enabled";

	/// <summary>保存、クリップボード、または貼り付け処理で受け渡すテキスト</summary>
	public const string TEXT = "text";

	/// <summary>クリップボード貼り付けなどで選択された処理モード</summary>
	public const string MODE = "mode";

	/// <summary>既存設定へ部分的に適用する設定オブジェクト</summary>
	public const string SETTINGS = "settings";

	/// <summary>保存または置換するカスタム装飾ルールの配列</summary>
	public const string CUSTOM_DECORATIONS = "customDecorations";

	/// <summary>位置とサイズを含むネイティブウィンドウ設定</summary>
	public const string WINDOW = "window";

	/// <summary>既定値へ戻す対象を表す設定項目のキー</summary>
	public const string ITEM_KEY = "itemKey";

	/// <summary>設定やセッションなどを保存するデータディレクトリのパス</summary>
	public const string DATA_DIR = "dataDir";

	/// <summary>ファイルの読み書きに使用する文字コード</summary>
	public const string ENCODING = "encoding";

	/// <summary>保存時に統一する改行コード。指定がなければ既存の改行を維持する</summary>
	public const string UNIFY_EOL = "unifyEol";

	/// <summary>読み込む画像を指す Markdown 上のパスまたは URL</summary>
	public const string PATH = "path";

	/// <summary>相対画像パスの解決基準となる編集中ドキュメントのパス</summary>
	public const string DOCUMENT_PATH = "documentPath";

	/// <summary>Data URL などとして Markdown 内へ埋め込まれた画像データ</summary>
	public const string EMBED = "embed";

	/// <summary>エクスポートするファイル形式を表す識別子</summary>
	public const string KIND = "kind";

	/// <summary>保存ダイアログへ初期表示する推奨ファイル名</summary>
	public const string SUGGESTED_NAME = "suggestedName";

	/// <summary>外部ブラウザーで開く HTTP または HTTPS の URL</summary>
	public const string URL = "url";

	/// <summary>ネイティブウィンドウへ表示するタイトル</summary>
	public const string TITLE = "title";

	/// <summary>別ウィンドウへ引き渡すタブの内容と表示状態</summary>
	public const string TAB = "tab";

	/// <summary>更新通知のスキップ対象となるリリースバージョン</summary>
	public const string VERSION = "version";
}
