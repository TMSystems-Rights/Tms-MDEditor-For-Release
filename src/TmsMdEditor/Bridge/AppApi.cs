// ==============================================
// Web の閉じ判断とメニュー操作をシェルへ渡す
// ==============================================

// ウィンドウとメニューの実体は MainForm が持つ
// この API は状態を持たず、Web 層の要求を渡すだけ。破棄もしない

using System.Text.Json;
using TmsMdEditor.Models;

namespace TmsMdEditor.Bridge;

/// <summary>
/// app:reportCloseReady と、シェルメニューの操作を MainForm へ渡す
/// </summary>
internal sealed class AppApi
{
	/// <summary>
	/// 閉じる判断とメニュー更新の宛先。API より長く生きる
	/// </summary>
	private readonly MainForm MAIN_FORM;

	/// <summary>
	/// アプリ操作 API を作る。フォームは借用し、ここでは破棄しない
	/// </summary>
	/// <param name="mainForm">閉じる判断とメニューの宛先。null は渡さない</param>
	public AppApi(MainForm mainForm)
	{
		MAIN_FORM = mainForm;
	}

	/// <summary>
	/// 未保存確認の結果をシェルへ渡し、閉じてよいときだけウィンドウを閉じ直す
	/// </summary>
	/// <param name="paramsElement">allowClose を持つ JSON。プロパティが無いときは閉じない</param>
	/// <returns>シェルへ渡したのと同じ可否。Web 層への応答に使う</returns>
	public CloseDecisionResult ReportCloseReady(JsonElement paramsElement)
	{
		// 閉じてよいか。プロパティが無い、または false のときはウィンドウを開いたままにする
		bool allowClose = paramsElement.TryGetProperty(BridgeProperty.ALLOW_CLOSE, out JsonElement allowCloseElement)
			&& allowCloseElement.GetBoolean();

		MAIN_FORM.CompleteCloseDecision(allowClose);
		return new CloseDecisionResult { AllowClose = allowClose };
	}

	/// <summary>
	/// 開いているシェルのドロップダウンを閉じる。Web 層の操作をメニューが隠したままにしない
	/// </summary>
	/// <returns>受付済みを表す ok。失敗は返さない</returns>
	public object DismissMenus()
	{
		MAIN_FORM.DismissShellMenus();
		return new { ok = true };
	}

	/// <summary>
	/// Web側のテーブル選択状態を上部メニューへ反映する
	/// </summary>
	/// <param name="paramsElement">操作 ID をキーにした活性状態。オブジェクトでなければ該当項目は無効になる</param>
	/// <returns>受付済みを表す ok。メニューが無い操作 ID は無視する</returns>
	public object UpdateTableMenuState(JsonElement paramsElement)
	{
		MAIN_FORM.UpdateTableMenuState(paramsElement);
		return new { ok = true };
	}

	/// <summary>
	/// メニューバーと、シェルが WebView より先に処理するショートカットを使えるか切り替える
	/// Web 層のモーダル画面を開いているあいだ、背面のノートをメニューから操作させないために使う
	/// </summary>
	/// <param name="paramsElement">enabled を持つ JSON。false のときだけ止める。無い、または真偽値でないときは使えるままにする</param>
	/// <returns>受付済みを表す ok。失敗は返さない</returns>
	public object SetShellMenuEnabled(JsonElement paramsElement)
	{
		// 止めるのは false が明示されたときだけ。値が壊れていてもメニューが戻らなくならないよう、既定は使える側にする
		bool enabled = !(paramsElement.ValueKind == JsonValueKind.Object
			&& paramsElement.TryGetProperty(BridgeProperty.ENABLED, out JsonElement enabledElement)
			&& enabledElement.ValueKind is JsonValueKind.False);

		MAIN_FORM.SetShellMenuEnabled(enabled);
		return new { ok = true };
	}
}
