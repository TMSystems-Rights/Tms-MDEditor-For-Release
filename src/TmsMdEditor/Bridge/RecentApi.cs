// ==============================================
// 最近使ったファイルの追加と削除を設定へ反映する
// ==============================================

// 一覧の実体は設定ファイルにあり、追加と削除の成功時だけメモリ上の設定とメニューを更新する
// 保存に失敗したときはメニューを変えず、結果のメッセージを Web 層へ返す

using System.Text.Json;
using TmsMdEditor.Models;

namespace TmsMdEditor.Bridge;

/// <summary>
/// recent:* を受けるブリッジ。件数の上限とパスの正規化は RecentFilesService が行う
/// </summary>
internal sealed class RecentApi
{
	/// <summary>
	/// 設定の読み書き先。API より長く生き、保存成功時だけ Config を差し替える
	/// </summary>
	private readonly AppContext APP_CONTEXT;

	/// <summary>
	/// 保存後に最近使ったファイルのメニューを描き直す宛先
	/// </summary>
	private readonly MainForm MAIN_FORM;

	/// <summary>
	/// 最近使ったファイル API を作る。フォームとコンテキストは借用する
	/// </summary>
	/// <param name="mainForm">メニューの再描画先。null は渡さない</param>
	/// <param name="appContext">設定と最近使ったファイルのサービス。null は渡さない</param>
	public RecentApi(MainForm mainForm, AppContext appContext)
	{
		MAIN_FORM    = mainForm;
		APP_CONTEXT  = appContext;
	}

	/// <summary>
	/// 最近使ったファイルのパスを新しい順で返す。空白の要素は含めない
	/// </summary>
	/// <returns>パスの一覧。0 件のときも Files は空で、失敗は返さない</returns>
	public RecentFilesResponse List()
	{
		return new RecentFilesResponse
		{
			Files = APP_CONTEXT.RecentFilesService.List(APP_CONTEXT.Config),
		};
	}

	/// <summary>
	/// ファイルを一覧の先頭へ加え、設定を保存する。成功したときだけメニューを更新する
	/// </summary>
	/// <param name="paramsElement">filePath を持つ JSON。無い、または空白のときは保存せず失敗を返す</param>
	/// <returns>保存結果。失敗時は Config が null で、メニューは変えない</returns>
	public SaveConfigResult Add(JsonElement paramsElement)
	{
		// 一覧の先頭へ加えるパス。プロパティが無い、null、空白のときは空文字で、保存せず失敗になる
		string filePath = paramsElement.TryGetProperty(BridgeProperty.FILE_PATH, out JsonElement filePathElement)
			? filePathElement.GetString() ?? string.Empty
			: string.Empty;

		// 保存結果。失敗時は Config が null で、メニューは変えない
		SaveConfigResult result = APP_CONTEXT.RecentFilesService.Add(APP_CONTEXT.ConfigStore, APP_CONTEXT.Config, filePath);
		ApplySavedConfig(result);
		return result;
	}

	/// <summary>
	/// 一覧からパスを外し、設定を保存する。成功したときだけメニューを更新する
	/// </summary>
	/// <param name="paramsElement">filePath を持つ JSON。無いときは保存せず失敗を返す</param>
	/// <returns>保存結果。失敗時はメニューを変えない</returns>
	public SaveConfigResult Remove(JsonElement paramsElement)
	{
		// 一覧から外すパス。プロパティが無い、または null のときは空文字で、保存せず失敗になる
		string filePath = paramsElement.TryGetProperty(BridgeProperty.FILE_PATH, out JsonElement filePathElement)
			? filePathElement.GetString() ?? string.Empty
			: string.Empty;

		// 保存結果。失敗時は Config が null で、メニューは変えない
		SaveConfigResult result = APP_CONTEXT.RecentFilesService.Remove(APP_CONTEXT.ConfigStore, APP_CONTEXT.Config, filePath);
		ApplySavedConfig(result);
		return result;
	}

	/// <summary>
	/// 保存に成功した設定をメモリへ反映し、最近使ったファイルのメニューを描き直す
	/// 失敗、または Config が null のときは何もしない
	/// </summary>
	/// <param name="result">Add または Remove の保存結果</param>
	private void ApplySavedConfig(SaveConfigResult result)
	{
		// 保存に成功し、かつ文書があるときだけメモリとメニューを更新する。片方でも欠けるとメニューは変えない
		if (result.Success && result.Config is not null)
		{
			APP_CONTEXT.Config = result.Config;
			MAIN_FORM.RefreshRecentFilesMenu();
		}
	}
}
