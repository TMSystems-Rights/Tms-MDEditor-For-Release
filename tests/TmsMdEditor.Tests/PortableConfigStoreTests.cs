// ==============================================
// ポータブル版が別の data へ移るのを拒否する
// ==============================================

// ポータブル版は exe の隣の data を設定の保存先にし、別の data ディレクトリへの移動は拒否する

using TmsMdEditor.Models;
using TmsMdEditor.Services;

namespace TmsMdEditor.Tests;

/// <summary>
/// 一時ディレクトリを exe の位置にして、ポータブル時の設定ストアを検証する
/// プロセスのポータブル状態は各テストの前後で戻す
/// </summary>
public sealed class PortableConfigStoreTests : IDisposable
{
	/// <summary>
	/// ポータブル exe の代わりに使う一時ディレクトリ
	/// 隣の data が設定の保存先になる。コンストラクタで作り、Dispose で削除する
	/// </summary>
	private readonly string EXE_DIR;

	/// <summary>
	/// 設定ストアへ渡す実ロガー。ログの文面は検証しない
	/// </summary>
	private readonly Logger LOGGER;

	/// <summary>
	/// data ディレクトリの指示を読む実ストア。ポータブル中は exe 隣の data を指す
	/// </summary>
	private readonly BootstrapConfigStore BOOTSTRAP_CONFIG_STORE;

	/// <summary>
	/// 検証対象の設定ストア。ポータブルを有効にしたあとに作る
	/// </summary>
	private readonly ConfigStore CONFIG_STORE;

	/// <summary>
	/// ポータブル状態を一度戻してから、一時ディレクトリを exe の位置として有効にする
	/// 設定ファイルはこの時点では作らない
	/// </summary>
	public PortableConfigStoreTests()
	{
		PortableRuntime.ResetForTests();
		EXE_DIR = Path.Combine(Path.GetTempPath(), $"tms-mdeditor-portable-cfg-{Guid.NewGuid():N}");
		PortableRuntime.EnableForTests(EXE_DIR);
		LOGGER = new Logger();
		BOOTSTRAP_CONFIG_STORE = new BootstrapConfigStore(LOGGER);
		CONFIG_STORE = new ConfigStore(LOGGER, BOOTSTRAP_CONFIG_STORE);
	}

	/// <summary>
	/// ポータブル状態を戻し、一時ディレクトリが残っていれば削除する
	/// </summary>
	public void Dispose()
	{
		PortableRuntime.ResetForTests();
		// 一時ディレクトリが残っているときだけ削除する。無いときは何もしない
		if (Directory.Exists(EXE_DIR))
		{
			Directory.Delete(EXE_DIR, recursive: true);
		}
	}

	/// <summary>
	/// 初回読込は exe の隣の data を保存先にし、data の中へ data を重ねない
	/// </summary>
	[Fact]
	public void Load_uses_flattened_data_dir_next_to_exe()
	{
		// 初回読込の成否。失敗時は Success が false で Message に理由がある
		LoadConfigResult result = CONFIG_STORE.Load();

		Assert.True(result.Success, result.Message);
		Assert.Equal(Path.Combine(EXE_DIR, "data"), AppPaths.DefaultDataDir);
		Assert.Equal(AppPaths.AppDataRoot, AppPaths.DefaultDataDir);
		Assert.True(File.Exists(AppPaths.GetConfigPath(AppPaths.DefaultDataDir)));
		Assert.False(Directory.Exists(Path.Combine(EXE_DIR, "data", "data")));
		Assert.True(CONFIG_STORE.GetDataDirInfo().IsPortable);
	}

	/// <summary>
	/// ブートストラップが別の data ディレクトリを指していても、ポータブル中は exe 隣の data を使う
	/// </summary>
	[Fact]
	public void Load_ignores_non_portable_data_dir_in_bootstrap()
	{
		// ブートストラップが指す、exe 隣ではない data。ポータブル中は使わない
		string foreign = Path.Combine(EXE_DIR, "foreign-data");
		Directory.CreateDirectory(foreign);
		Directory.CreateDirectory(AppPaths.AppDataRoot);
		File.WriteAllText(
			AppPaths.BootstrapConfigPath,
			$$"""
			{"schemaVersion":1,"dataDir":"{{foreign.Replace("\\", "\\\\")}}"}
			""");

		// 別ディレクトリを指すブートストラップを無視した読込結果
		LoadConfigResult result = CONFIG_STORE.Load();

		Assert.True(result.Success, result.Message);
		Assert.Equal(AppPaths.DefaultDataDir, BOOTSTRAP_CONFIG_STORE.Load().DataDir);
		Assert.True(File.Exists(AppPaths.GetConfigPath(AppPaths.DefaultDataDir)));
		Assert.False(File.Exists(AppPaths.GetConfigPath(foreign)));
	}

	/// <summary>
	/// ポータブル中の data ディレクトリ移動は失敗し、保存先は exe 隣の data のまま残る
	/// </summary>
	[Fact]
	public void MigrateDataDir_is_rejected()
	{
		CONFIG_STORE.Load();
		// 別ディレクトリへの移動結果。ポータブル中は Success が false
		MigrateDataDirResult result = CONFIG_STORE.MigrateDataDir(Path.Combine(EXE_DIR, "elsewhere"));

		Assert.False(result.Success);
		Assert.Contains("ポータブル版", result.Message);
		Assert.Equal(AppPaths.DefaultDataDir, BOOTSTRAP_CONFIG_STORE.Load().DataDir);
	}
}
