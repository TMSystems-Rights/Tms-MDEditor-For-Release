// ==============================================
// ブリッジ要求を API へ振り分ける
// ==============================================

// method 名で各 API へ振り分け、id があるときだけ JSON 応答を返す
// 処理中の例外はログへ残し、呼び出し元へは error 応答として返す。未対応の method も同様

using System.Text.Json;
using TmsMdEditor.Models;
using TmsMdEditor.Services;

namespace TmsMdEditor.Bridge;

/// <summary>
/// Web 層からの JSON 要求を、設定、ファイル、更新などの API へ振り分ける
/// 応答の往復は MainForm が行い、このクラスはウィンドウを直接閉じない
/// </summary>
internal sealed class BridgeRouter
{
	/// <summary>
	/// 設定、ログ、ノート位置の参照先。ルーターより長く生き、ここからは破棄しない
	/// </summary>
	private readonly AppContext APP_CONTEXT;

	/// <summary>
	/// config:* の取得と保存。コンストラクタで作り、要求のたびに使い回す
	/// </summary>
	private readonly ConfigApi CONFIG_API;

	/// <summary>
	/// file:* の読み書きとダイアログ。コンストラクタで作り、要求のたびに使い回す
	/// </summary>
	private readonly FileApi FILE_API;

	/// <summary>
	/// recent:* の一覧更新。保存成功時にメニューも更新する
	/// </summary>
	private readonly RecentApi RECENT_API;

	/// <summary>
	/// window:* のタイトルとタブ切り離し
	/// </summary>
	private readonly WindowApi WINDOW_API;

	/// <summary>
	/// shell:* とフォルダ選択。CSS スニペットのフォルダを開くときも使う
	/// </summary>
	private readonly ShellApi SHELL_API;

	/// <summary>
	/// 閉じる判断と、シェルメニューの更新
	/// </summary>
	private readonly AppApi APP_API;

	/// <summary>
	/// clipboard:* の読み書きと、エディタ向けの貼り付け変換
	/// </summary>
	private readonly ClipboardApi CLIPBOARD_API;

	/// <summary>
	/// CSS スニペットの一覧とフォルダパス。ルーターと同時に作り、設定ストアを借用する
	/// </summary>
	private readonly CssSnippetService CSS_SNIPPET_SERVICE;

	/// <summary>
	/// update:* の確認、取得、適用。起動時チェックもここから始める
	/// </summary>
	private readonly UpdateApi UPDATE_API;

	/// <summary>
	/// session:save。副ウィンドウでは保存しない
	/// </summary>
	private readonly SessionApi SESSION_API;

	/// <summary>
	/// HTML の PDF 出力と印刷 UI。所有は MainForm にあり、ルーターは破棄しない
	/// </summary>
	private readonly PrintExportService PRINT_EXPORT_SERVICE;

	/// <summary>
	/// 各 API を作り、セッション保存の所有者を SessionApi へ渡す
	/// </summary>
	/// <param name="mainForm">メニュー、タイトル、イベント送信の宛先。null は渡さない</param>
	/// <param name="appContext">設定、ファイル、ログの参照先。ルーターより長く生きる</param>
	/// <param name="isSessionOwner">true のときだけ session:save がタブ構成を書く</param>
	/// <param name="printExportService">印刷と PDF。フォームの終了時に破棄される。null は渡さない</param>
	public BridgeRouter(MainForm mainForm, AppContext appContext, bool isSessionOwner, PrintExportService printExportService)
	{
		APP_CONTEXT = appContext;
		PRINT_EXPORT_SERVICE = printExportService;
		CONFIG_API  = new ConfigApi(appContext, mainForm.RefreshSettingsMenuShortcutDisplays);
		FILE_API    = new FileApi(appContext);
		RECENT_API  = new RecentApi(mainForm, appContext);
		WINDOW_API  = new WindowApi(mainForm);
		SHELL_API   = new ShellApi(appContext);
		APP_API     = new AppApi(mainForm);
		CLIPBOARD_API = new ClipboardApi(appContext);
		CSS_SNIPPET_SERVICE = new CssSnippetService(appContext.ConfigStore, appContext.Logger);
		UPDATE_API  = new UpdateApi(mainForm, appContext);
		SESSION_API = new SessionApi(appContext.SessionStore, isSessionOwner);
	}

	/// <summary>
	/// method に対応する処理を実行し、id があるときだけ JSON 応答を返す
	/// 例外と未対応の method はログへ残し、id があるときは error 応答に変える。id の無い通知は null
	/// </summary>
	/// <param name="request">method を持つ要求 JSON。params が無いときは空として各 API へ渡す</param>
	/// <returns>応答 JSON。通知のみの場合は null</returns>
	public async Task<string?> HandleRequestAsync(JsonElement request)
	{
		// 応答を対応付ける要求 ID。無い通知は null で、応答 JSON を返さない
		string? id   = request.TryGetProperty(BridgeProperty.ID, out JsonElement idElement) ? idElement.GetString() : null;
		// 振り分け先のメソッド名。null のときは空文字で、未対応として失敗する
		string method  = request.GetProperty(BridgeProperty.METHOD).GetString() ?? string.Empty;
		// API へ渡す引数。params が無いときは default で、各 API は未指定として扱う
		JsonElement paramsElement = request.TryGetProperty(BridgeProperty.PARAMS, out JsonElement rawParams)
			? rawParams
			: default;

		try
		{
			// method 名ごとの処理。未対応は破棄側で例外にし、id があるときだけ error 応答にする
			object? result = method switch
			{
				// 疎通確認。message が無ければ pong と、応答を作った時刻を返す
				BridgeMethod.PING              => HandlePing(paramsElement),
				// Web 層のログを日次ログへ写す。level が不明なら INFO
				BridgeMethod.LOG_WRITE          => HandleLogWrite(paramsElement),
				// ディスクを読み直さず、メモリ上の設定と保存先を返す
				BridgeMethod.CONFIG_GET         => CONFIG_API.GetConfig(),
				// settings、装飾、ウィンドウのいずれか一つを保存する。対象が無ければ失敗
				BridgeMethod.CONFIG_UPDATE      => CONFIG_API.Update(paramsElement),
				// 指定した設定項目だけを既定値へ戻す。未知のキーは失敗
				BridgeMethod.CONFIG_RESET_ITEM   => CONFIG_API.ResetItem(paramsElement),
				// データ保存先以外を既定値へ戻す
				BridgeMethod.CONFIG_RESET_ALL    => CONFIG_API.ResetAll(),
				// 現在と既定のデータ保存先を返す。設定ファイルは読み直さない
				BridgeMethod.CONFIG_GET_DATA_DIR  => CONFIG_API.GetDataDir(),
				// params が未指定か null のときだけフォルダ選択。値があるときはそのパスへ移す。両方の条件が同時には成立しない
				BridgeMethod.CONFIG_CHANGE_DATA_DIR => paramsElement.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null
					? CONFIG_API.ChangeDataDirWithDialog()
					: CONFIG_API.ChangeDataDir(paramsElement),
				// スニペットの配置と有効状態を返す
				BridgeMethod.CSS_SNIPPETS_LIST       => CSS_SNIPPET_SERVICE.List(),
				// スニペット保存フォルダをエクスプローラーで開く。フォルダが無いときは例外
				BridgeMethod.CSS_SNIPPETS_OPEN_FOLDER => SHELL_API.OpenFolder(CSS_SNIPPET_SERVICE.GetDirectoryPath()),
				// 文字コードを自動判定して読み、その絶対パスを監視対象に加える
				BridgeMethod.FILE_OPEN              => FILE_API.Open(paramsElement),
				// 指定した文字コードで読む。名前が未対応のときは例外
				BridgeMethod.FILE_OPEN_WITH_ENCODING  => FILE_API.OpenWithEncoding(paramsElement),
				// ファイル選択ダイアログ。キャンセルは例外にせず Canceled にする
				BridgeMethod.FILE_OPEN_DIALOG        => FILE_API.OpenDialog(),
				// 本文を保存し、書く直前だけ外部変更の再読込を抑止する
				BridgeMethod.FILE_SAVE              => FILE_API.Save(paramsElement),
				// params が未指定のときだけ初期パス無し。値があるときはそのパスを初期表示にする
				BridgeMethod.FILE_SAVE_AS_DIALOG      => paramsElement.ValueKind == JsonValueKind.Undefined
					? FILE_API.SaveAsDialog(default)
					: FILE_API.SaveAsDialog(paramsElement),
				// HTML または PDF の保存先を選ぶ。ファイルはまだ書かない
				BridgeMethod.FILE_EXPORT_DIALOG      => FILE_API.ExportDialog(paramsElement),
				// 生成済みテキストを UTF-8 で書く。監視の抑止はしない
				BridgeMethod.FILE_WRITE_UTF8         => FILE_API.WriteUtf8(paramsElement),
				// 生成済み HTML を PDF へ書く。UI スレッドへ戻してから完了する
				BridgeMethod.EXPORT_PRINT_TO_PDF      => await PRINT_EXPORT_SERVICE.PrintToPdfAsync(PrintExportService.ReadRequest(paramsElement))
					.ConfigureAwait(true),
				// Windows の印刷画面を出す。UI スレッドへ戻してから完了する
				BridgeMethod.EXPORT_SHOW_PRINT_UI => await PRINT_EXPORT_SERVICE.ShowPrintUiAsync(PrintExportService.ReadRequest(paramsElement))
					.ConfigureAwait(true),
				// params が未指定のときも空の引数で Data URL を読む。失敗は結果の Error に入れる
				BridgeMethod.FILE_READ_IMAGE_AS_DATA_URL => paramsElement.ValueKind == JsonValueKind.Undefined
					? FILE_API.ReadImageAsDataUrl(default)
					: FILE_API.ReadImageAsDataUrl(paramsElement),
				// params が未指定のときも空の引数で絶対パスを解決する。バイトは返さない
				BridgeMethod.FILE_RESOLVE_LOCAL_IMAGE => paramsElement.ValueKind == JsonValueKind.Undefined
					? FILE_API.ResolveLocalImage(default)
					: FILE_API.ResolveLocalImage(paramsElement),
				// 最近使ったファイルのパスを新しい順で返す。0 件でも失敗にはしない
				BridgeMethod.RECENT_LIST              => RECENT_API.List(),
				// パスを一覧の先頭へ加え、成功したときだけメニューを更新する
				BridgeMethod.RECENT_ADD               => RECENT_API.Add(paramsElement),
				// パスを一覧から外し、成功したときだけメニューを更新する
				BridgeMethod.RECENT_REMOVE            => RECENT_API.Remove(paramsElement),
				// ネイティブウィンドウのタイトルを差し替える。title が無ければ製品名
				BridgeMethod.WINDOW_SET_TITLE          => WINDOW_API.SetTitle(paramsElement),
				// ウィンドウの外へ出たタブを、別ウィンドウか新しいプロセスへ渡す
				BridgeMethod.WINDOW_DETACH_TAB         => WINDOW_API.DetachTab(paramsElement),
				// エクスプローラーでファイルを選択した状態にする。ファイルが無いときは例外
				BridgeMethod.SHELL_SHOW_IN_FOLDER       => SHELL_API.ShowInFolder(paramsElement),
				// http または https を、設定が custom ならそのコマンドで開く
				BridgeMethod.SHELL_OPEN_EXTERNAL       => SHELL_API.OpenExternal(paramsElement),
				// 未保存確認の結果を受け、閉じてよいときだけウィンドウを閉じ直す
				BridgeMethod.APP_REPORT_CLOSE_READY     => APP_API.ReportCloseReady(paramsElement),
				// 次回起動用のタブ構成を保存する。副ウィンドウは保存しない
				BridgeMethod.SESSION_SAVE             => SESSION_API.Save(paramsElement),
				// ノートごとのカーソル位置とスクロール位置を保存する
				BridgeMethod.NOTE_VIEW_POSITIONS_SAVE   => APP_CONTEXT.NoteViewPositionStore.Save(paramsElement),
				// 開いているシェルのドロップダウンを閉じる
				BridgeMethod.UI_DISMISS_MENUS          => APP_API.DismissMenus(),
				// テーブル選択に合わせて上部メニューの活性を変える。未知の操作 ID は無視する
				BridgeMethod.UI_UPDATE_TABLE_MENU_STATE  => APP_API.UpdateTableMenuState(paramsElement),
				// 設定画面などを開いているあいだ、メニューバーとシェルが先に取るショートカットを止める
				BridgeMethod.UI_SET_SHELL_MENU_ENABLED   => APP_API.SetShellMenuEnabled(paramsElement),
				// Unicode テキストを読む。テキストが無ければ空文字
				BridgeMethod.CLIPBOARD_READ_TEXT       => CLIPBOARD_API.ReadText(),
				// Unicode テキストを書く。空文字のときはクリップボードを空にする
				BridgeMethod.CLIPBOARD_WRITE_TEXT      => CLIPBOARD_API.WriteText(paramsElement),
				// 画像、表、テキストの順に Markdown へ変換する。失敗は結果の Error
				BridgeMethod.CLIPBOARD_PASTE_FOR_EDITOR => CLIPBOARD_API.PasteForEditor(paramsElement),
				// 貼り付け画像の保存先フォルダを選ぶ。キャンセルは例外にしない
				BridgeMethod.SHELL_PICK_FOLDER         => SHELL_API.PickFolder(),
				// 新しいリリースがあるかを確認する。通信失敗は status が error
				BridgeMethod.UPDATE_CHECK             => await UPDATE_API.CheckAsync().ConfigureAwait(false),
				// 検出済みインストーラーを取得する。ポータブル版は取得しない
				BridgeMethod.UPDATE_DOWNLOAD          => await UPDATE_API.DownloadAsync().ConfigureAwait(false),
				// 進行中の取得を中止する。取得していなくても成功を返す
				BridgeMethod.UPDATE_CANCEL_DOWNLOAD    => UPDATE_API.CancelDownload(),
				// 検出中のバージョンを起動時通知から外す。別バージョンは保存しない
				BridgeMethod.UPDATE_SKIP_VERSION       => UPDATE_API.SkipVersion(paramsElement),
				// 終了後にインストーラーを起動するよう予約してウィンドウを閉じる
				BridgeMethod.UPDATE_APPLY_NOW          => UPDATE_API.ApplyNow(),
				// 公式の入手ページを既定のブラウザで開く
				BridgeMethod.UPDATE_OPEN_OFFICIAL_PAGE  => UPDATE_API.OpenOfficialPage(),
				_ => throw new InvalidOperationException($"未対応のメソッドです: {method}"),
			};

			// 応答を返す相手がいない通知。id が null のときは JSON を作らない
			if (id is null)
			{
				return null;
			}

			// 要求 ID と API の戻り。Web 層が id で要求と対応付ける
			string response = JsonSerializer.Serialize(new
			{
				// 要求と同じ id。この分岐では null にならない
				id,
				// API の戻り。失敗は catch 側の error になる
				result,
			}, BridgeJson.OPTIONS);

			return response;
		}
		catch (Exception ex)
		{
			// 失敗した method と例外メッセージ。id の無い通知は応答を返さない
			APP_CONTEXT.Logger.Error(LogCategory.BRIDGE, "ブリッジ要求の処理に失敗しました", new Dictionary<string, object?>
			{
				// 失敗したブリッジメソッド名。空なら未対応の空文字
				[LogProperty.METHOD] = method,
				// 例外メッセージ。スタックはここには載せない
				[LogProperty.ERROR]  = ex.Message,
			});

			// 通知には error 応答も返さない。id があるときだけ Web 層へ失敗を返す
			if (id is null)
			{
				return null;
			}

			// 要求 ID と失敗理由。message だけを載せる
			string errorResponse = JsonSerializer.Serialize(new
			{
				// 要求と同じ id。この分岐では null にならない
				id,
				// 失敗オブジェクト。本文は例外メッセージ
				error = new
				{
					// Web 層へ見せる失敗理由。空のこともある
					message = ex.Message,
				},
			}, BridgeJson.OPTIONS);

			return errorResponse;
		}
	}

	/// <summary>
	/// 起動時の更新チェックを非同期で始める。同日に確認済みなら UpdateApi 側で何もしない
	/// 失敗はイベントで Web 層へ知らせ、ここからは例外を出さない
	/// </summary>
	public void StartStartupUpdateCheck() => UPDATE_API.StartStartupCheck();

	/// <summary>
	/// 疎通確認のメッセージと、応答を作ったローカル時刻を返す
	/// message が無いときは pong を返す
	/// </summary>
	/// <param name="paramsElement">message を持つ JSON。未指定やオブジェクト以外のときは pong</param>
	/// <returns>message と、ISO 8601 の now</returns>
	private static object HandlePing(JsonElement paramsElement)
	{
		// 応答メッセージ。message が無いときは pong
		string message = "pong";

		// params があり、かつ message プロパティがあるときだけ差し替える。片方でも欠けると pong のまま
		if (paramsElement.ValueKind != JsonValueKind.Undefined
			&& paramsElement.TryGetProperty(BridgeProperty.MESSAGE, out JsonElement messageElement))
		{
			// null の message は pong のまま残す。空文字はそのまま返す
			message = messageElement.GetString() ?? message;
		}

		// 疎通確認の応答。message と、応答を作ったローカル時刻
		return new
		{
			// 受け取った message。空文字もありうる
			message,
			// 応答を作ったローカル時刻。ISO 8601
			now = DateTimeOffset.Now.ToString("o"),
		};
	}

	/// <summary>
	/// Web 層のログを日次ログへ写す。level が不明なときは INFO にする
	/// params が無いときは何も書かず成功を返す
	/// </summary>
	/// <param name="paramsElement">level、source、message を持つ JSON。未指定の level は INFO、source は web</param>
	/// <returns>受付済みを表す ok。ログ書き込みの失敗はロガー側に任せ、ここは成功を返す</returns>
	private object HandleLogWrite(JsonElement paramsElement)
	{
		// params が無い通知。ログは書かず、受付済みだけ返す
		if (paramsElement.ValueKind == JsonValueKind.Undefined)
		{
			return new { ok = true };
		}

		// 重大度。プロパティが無い、または null のときは INFO
		string level   = paramsElement.TryGetProperty(BridgeProperty.LEVEL, out JsonElement levelElement) ? levelElement.GetString() ?? "INFO" : "INFO";
		// 発生元。プロパティが無い、または null のときは web
		string source  = paramsElement.TryGetProperty(BridgeProperty.SOURCE, out JsonElement sourceElement) ? sourceElement.GetString() ?? "web" : "web";
		// 本文。プロパティが無い、または null のときは空文字のログを書く
		string message = paramsElement.TryGetProperty(BridgeProperty.MESSAGE, out JsonElement messageElement) ? messageElement.GetString() ?? string.Empty : string.Empty;

		switch (level.ToUpperInvariant())
		{
		// 重大度が ERROR のとき。エラーログとして残す
		case "ERROR":
			APP_CONTEXT.Logger.Error(source, message);
			break;
		// 重大度が WARN のとき。警告ログとして残す
		case "WARN":
			APP_CONTEXT.Logger.Warn(source, message);
			break;
		// 重大度が DEBUG のとき。デバッグログとして残す
		case "DEBUG":
			APP_CONTEXT.Logger.Debug(source, message);
			break;
		default:
			APP_CONTEXT.Logger.Info(source, message);
			break;
		}

		return new { ok = true };
	}
}
