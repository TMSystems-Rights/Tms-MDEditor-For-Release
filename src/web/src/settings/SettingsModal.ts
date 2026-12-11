/**
 * 設定ダイアログを組み立て、変更を C# へ保存して画面へ返す
 * 設定ファイルの場所はブリッジに任せ、このモジュールは入力と表示を持つ
 * @file
 */
import { BRIDGE_METHOD, InvokeBridge } from '../bridge';
import { IsCssHexColor, ToColorInputValue } from '../app/imageBorder';
import type { AppSettings, ConfigGetResponse, ContextMenuSettings, CustomDecorationRule, CssSnippetsResponse, DataDirInfo, KeybindingsSettings, ListNumberingSettings, MigrateDataDirResponse, PickFolderResult, SaveConfigResponse } from '../types/app';
import { FormatListNumberLabel, LIST_NUMBER_ENCLOSURE_OPTIONS, LIST_NUMBER_KIND_OPTIONS, LIST_NUMBERING_LEVEL_KEYS, ResolveListNumbering } from '../livePreview/orderedListLabels';
import { FindShortcutConflicts, IsKnownWindowsReservedShortcut, ShortcutFromKeyboardEvent } from '../utils/keybindings';
import { FormatDateTime } from '../utils/dateTimeFormat';
import { CreateNewCustomDecorationRule, NormalizeCustomDecorationRules, ValidateCustomDecorationRules } from './customDecorationRules';
import { GetCssSnippetsReloadStatus } from './cssSnippets';
import { CONTEXT_MENU_ITEM_LABELS, CreateDefaultContextMenuSettings, IsContextMenuSeparator, MoveContextMenuItem, NormalizeContextMenuSettings, type ContextMenuKind } from './contextMenuSettings';

/**
 * 設定ダイアログを開くときに渡す現在値と、保存後の反映先
 * ダイアログはこれを複製して編集し、成功したときだけコールバックを呼ぶ
 */
type SettingsModalOptions = {
	/** 開いた時点の画面設定。ダイアログ内では複製して編集する */
	settings: AppSettings;
	/** 開いた時点のカスタム装飾。無効なルールも含む */
	customDecorations: CustomDecorationRule[];
	/** データディレクトリの場所 */
	dataDirInfo: DataDirInfo;
	/** ポータブル起動か。未設定のときは dataDirInfo 側を見る */
	isPortable?: boolean;
	/** 開いた時点の CSS スニペット一覧 */
	cssSnippets: CssSnippetsResponse;
	/** 添付フォルダが空のときに示す既定パス。不明なら未設定 */
	defaultAttachmentFolder?: string;
	/**
	 * 設定の保存に成功したとき、新しい設定を画面へ渡す
	 * @param settings - 保存後の画面設定
	 */
	OnSettingsApplied: (settings: AppSettings) => void;
	/**
	 * 装飾ルールの保存に成功したとき、新しいルールを画面へ渡す
	 * @param rules - 保存後のルール。無効なものも含む
	 */
	OnCustomDecorationsApplied: (rules: CustomDecorationRule[]) => void;
	/**
	 * スニペットの読み直しに成功したとき、一覧を画面へ渡す
	 * @param response - 読み直したスニペット
	 */
	OnCssSnippetsApplied: (response: CssSnippetsResponse) => void;
	/**
	 * ダイアログを閉じ、背面の操作を戻したあとに呼ぶ
	 * 開いているあいだ背面はフォーカスを受けないため、閉じたあとの入力先はここで戻す
	 */
	OnClosed: () => void;
};

/** 設定の 1 入力。テキスト、数値、チェック、選択のいずれか */
type SettingControl = HTMLInputElement | HTMLSelectElement;

/**
 * 設定キーと、その値を出す入力の対応
 * 再描画のたびに作り直す
 */
type ControlBinding = {
	/** `outline.width` のようなドット区切りの設定キー */
	key: string;
	/** そのキーを表示している入力 */
	control: SettingControl;
};

/**
 * 設定画面に出す 1 つのショートカット
 * 固定のショートカットはここには含めない
 */
type KeybindingDefinition = {
	/** `KeybindingsSettings` のプロパティ名 */
	key: keyof KeybindingsSettings;
	/** 画面に出す操作名 */
	label: string;
};

/**
 * 変更できるショートカットの表示順
 * 実行中には変えない
 */
const KEYBINDING_DEFINITIONS: KeybindingDefinition[] = [
	{ key: 'newFile', label: '新規作成' },
	{ key: 'openFile', label: 'ファイルを開く' },
	{ key: 'save', label: '保存' },
	{ key: 'saveAs', label: '名前を付けて保存' },
	{ key: 'closeTab', label: 'タブを閉じる' },
	{ key: 'nextTab', label: '次のタブ' },
	{ key: 'prevTab', label: '前のタブ' },
	{ key: 'find', label: '検索' },
	{ key: 'replace', label: '置換' },
	{ key: 'findNext', label: '次を検索' },
	{ key: 'findPrev', label: '前を検索' },
	{ key: 'toggleViewMode', label: '表示モード切替' },
	{ key: 'toggleOutline', label: 'アウトラインを表示 / 非表示' },
	{ key: 'splitHorizontal', label: '上下分割' },
	{ key: 'splitVertical', label: '左右分割' },
	{ key: 'unsplit', label: '分割解除' },
	{ key: 'toggleCheckbox', label: 'チェックボックス切替' },
	{ key: 'exportHtml', label: 'HTMLとしてエクスポート' },
	{ key: 'exportPdf', label: 'PDFとしてエクスポート' },
	{ key: 'print', label: '印刷' },
	{ key: 'pastePlain', label: 'プレーンテキストとして貼り付け' },
	{ key: 'insertDate', label: '現在の日付を挿入' },
	{ key: 'insertTime', label: '現在の時刻を挿入' }
];

/**
 * 設定では変えられないショートカットの表示
 * キーは画面の操作名、値は押すキー
 */
const FIXED_SHORTCUTS: Record<string, string> = {
	元に戻す: 'Ctrl+Z',
	やり直し: 'Ctrl+Y',
	フォントサイズ拡大: 'Ctrl+Shift+=',
	フォントサイズ縮小: 'Ctrl+-',
	フォントサイズリセット: 'Ctrl+0'
};

/**
 * 設定ダイアログ
 * 開いているあいだの編集値を持ち、保存に成功した分だけ呼び出し元へ返す
 */
export class SettingsModal {
	/** 編集中の画面設定。開くときに複製し、保存成功で更新する */
	private settings: AppSettings;

	/** 編集中のカスタム装飾。開くときに複製する */
	private customDecorations: CustomDecorationRule[];

	/** 現在のデータディレクトリ。移動に成功すると更新する */
	private dataDirInfo: DataDirInfo;

	/** ポータブル起動か。true のときはデータディレクトリを動かせない */
	private readonly IS_PORTABLE: boolean;

	/** 最新のスニペット一覧。再読込で置き換わる */
	private cssSnippets: CssSnippetsResponse;

	/** 添付フォルダが空のときに入力へ示す既定パス。不明なら空文字 */
	private readonly DEFAULT_ATTACHMENT_FOLDER: string;

	/** 開いたときに渡された設定と、保存後のコールバック */
	private readonly OPTIONS: SettingsModalOptions;

	/** ダイアログの背面。閉じると文書から外す */
	private readonly BACKDROP: HTMLDivElement;

	/** ダイアログ本体。再描画のたびに中身を空にする */
	private readonly CONTENT: HTMLDivElement;

	/** 保存結果を出す状態行 */
	private readonly STATUS: HTMLParagraphElement;

	/** 開いているあいだ inert にした背面の要素。閉じるとき、このダイアログが付けた要素だけ inert を外す */
	private readonly INERT_ELEMENTS: HTMLElement[] = [];

	/** いま画面にある入力と設定キー。再描画で作り直す */
	private readonly BINDINGS: ControlBinding[] = [];

	/** スニペットのチェック一覧。描画前は null */
	private snippetsList: HTMLDivElement | null = null;

	/** スニペットフォルダのパス表示。描画前は null */
	private snippetDirectoryPath: HTMLParagraphElement | null = null;

	/** スニペット読み込みエラーの表示。描画前は null */
	private snippetError: HTMLParagraphElement | null = null;

	/** データディレクトリのパス入力。描画前は null */
	private dataDirInput: HTMLInputElement | null = null;

	/** データディレクトリを既定へ戻すボタン。描画前は null */
	private dataDirResetButton: HTMLButtonElement | null = null;

	/** 外部ブラウザのコマンド行。描画前は null */
	private externalBrowserCommandRow: HTMLDivElement | null = null;

	/** 外部ブラウザのコマンド入力。描画前は null */
	private externalBrowserCommandInput: HTMLInputElement | null = null;

	/** カスタム装飾の一覧。描画前は null */
	private decorationsList: HTMLDivElement | null = null;

	/** 装飾ルールを追加するボタン。保存中は無効にする */
	private decorationAddButton: HTMLButtonElement | null = null;

	/** メニュー種別から、その項目一覧の要素 */
	private readonly CONTEXT_MENU_LISTS = new Map<ContextMenuKind, HTMLDivElement>();

	/** 採番ルールの見本を、保持している設定値で書き直す関数。描き直すたびに空から積み直す */
	private readonly LIST_NUMBERING_SAMPLE_UPDATERS: Array<() => void> = [];

	/** 日付と時刻の書式の見本を、入力欄の値で書き直す関数。描き直すたびに空から積み直す */
	private readonly DATE_TIME_SAMPLE_UPDATERS: Array<() => void> = [];

	/**
	 * 設定ダイアログの要素を作り、渡された設定は複製して持つ
	 * この時点では文書へ出さない
	 * @param options - 現在の設定と、保存後に画面へ戻すコールバック
	 */
	public constructor(options: SettingsModalOptions) {
		// 編集途中のUI操作で呼び出し元の設定オブジェクトを書き換えないよう、可変部分を複製して保持する
		this.OPTIONS                   = options;
		this.settings                  = { ...options.settings, contextMenu: NormalizeContextMenuSettings(options.settings.contextMenu) };
		this.customDecorations         = options.customDecorations.map((rule) => ({ ...rule }));
		this.dataDirInfo               = options.dataDirInfo;
		this.IS_PORTABLE               = options.isPortable === true || options.dataDirInfo.isPortable === true;
		this.cssSnippets               = options.cssSnippets;
		this.DEFAULT_ATTACHMENT_FOLDER = options.defaultAttachmentFolder ?? '';
		this.BACKDROP                  = document.createElement('div');
		this.CONTENT                   = document.createElement('div');
		this.STATUS                    = document.createElement('p');

		this.BACKDROP.className = 'tms-mde-dialog-backdrop tms-mde-settings-backdrop';
		// Escape でダイアログを閉じる。他のキーは入力のままにする
		this.BACKDROP.addEventListener('keydown', (event) => {
			// Escape のときだけ閉じる。入力中の文字キーでは閉じない
			if (event.key === 'Escape') {
				event.preventDefault();
				this.Close();
			}
		});

		this.CONTENT.className = 'tms-mde-settings-dialog';
		this.CONTENT.setAttribute('role', 'dialog');
		this.CONTENT.setAttribute('aria-modal', 'true');
		this.CONTENT.setAttribute('aria-labelledby', 'tmsMdeSettingsTitle');

		this.STATUS.className = 'tms-mde-settings-status';
		this.STATUS.setAttribute('role', 'status');
	}

	/**
	 * ダイアログを描いて文書へ出し、背面の画面を操作できなくする
	 * 最初のナビ項目へフォーカスする
	 */
	public Open(): void {
		this.Render();
		this.BACKDROP.appendChild(this.CONTENT);
		document.body.appendChild(this.BACKDROP);
		this.SetBackgroundInert();
		this.CONTENT.querySelector<HTMLButtonElement>('.tms-mde-settings-nav-button')?.focus();
	}

	/**
	 * body 直下のうち、このダイアログ以外の要素へ inert を付ける
	 * 背面のエディタは設定の反映のたびに描き直され、描画後に自分へフォーカスしようとする
	 * inert にするとフォーカス、クリック、キー入力、スクロールのどれも受けず、プログラムからの focus() も効かない
	 * 開いたあとに body へ足される要素（メニュー、通知、他のダイアログ）は対象にしない
	 */
	private SetBackgroundInert(): void {
		Array.from(document.body.children).forEach((element) => {
			// このダイアログ自身、HTML 以外の要素、もともと inert の要素は触らない。閉じたときに外す対象へも入れない
			if (element === this.BACKDROP || !(element instanceof HTMLElement) || element.inert) {
				return;
			}

			element.inert = true;
			this.INERT_ELEMENTS.push(element);
		});
	}

	/**
	 * SetBackgroundInert が付けた inert を外す。もともと inert だった要素はそのまま残す
	 */
	private RestoreBackgroundInert(): void {
		this.INERT_ELEMENTS.forEach((element) => {
			element.inert = false;
		});
		this.INERT_ELEMENTS.length = 0;
	}

	// ----------------------------------------------
	// 画面の構築
	// ----------------------------------------------

	/**
	 * ダイアログの中身を空にして、各セクションを描き直す
	 * データディレクトリ変更後も、古い入力の参照を残さない
	 */
	private Render(): void {
		// dataDir変更後などの再構築でも古いDOM参照を使わないよう、バインド情報から作り直す
		this.CONTENT.innerHTML = '';
		this.BINDINGS.length   = 0;
		this.CONTEXT_MENU_LISTS.clear();
		this.LIST_NUMBERING_SAMPLE_UPDATERS.length = 0;
		this.DATE_TIME_SAMPLE_UPDATERS.length      = 0;

		// タイトルと閉じるボタンを置くヘッダー
		const HEADER     = document.createElement('header');
		HEADER.className = 'tms-mde-settings-header';

		// ダイアログの名前。aria-labelledby がこの id を指す
		const TITLE       = document.createElement('h2');
		TITLE.id          = 'tmsMdeSettingsTitle';
		TITLE.textContent = '設定';

		// ダイアログを閉じるボタン。保存はしない
		const CLOSE_BUTTON       = document.createElement('button');
		CLOSE_BUTTON.type        = 'button';
		CLOSE_BUTTON.className   = 'tms-mde-settings-close';
		CLOSE_BUTTON.textContent = '閉じる';
		// クリックでダイアログを閉じる。未保存の入力はその場の値のまま残る
		CLOSE_BUTTON.addEventListener('click', () => this.Close());
		HEADER.append(TITLE, CLOSE_BUTTON);

		// 左のナビと右の節を横に並べる領域
		const LAYOUT         = document.createElement('div');
		LAYOUT.className     = 'tms-mde-settings-layout';
		// 節を切り替えるボタンの並び
		const NAVIGATION     = document.createElement('nav');
		NAVIGATION.className = 'tms-mde-settings-navigation';
		NAVIGATION.setAttribute('aria-label', '設定分類');
		// 各節の本体。一度に表示するのは一つ
		const SECTIONS     = document.createElement('div');
		SECTIONS.className = 'tms-mde-settings-sections';

		// ナビゲーションと対応セクションを同時に登録し、data-sectionを切替キーとして共有する
		this.AddSection(NAVIGATION, SECTIONS, 'appearance', '外観', (section) => this.RenderAppearance(section));
		this.AddSection(NAVIGATION, SECTIONS, 'editor', 'エディタ', (section) => this.RenderEditor(section));
		this.AddSection(NAVIGATION, SECTIONS, 'listNumbering', 'リスト番号', (section) => this.RenderListNumbering(section));
		this.AddSection(NAVIGATION, SECTIONS, 'save', '保存', (section) => this.RenderSave(section));
		this.AddSection(NAVIGATION, SECTIONS, 'file', 'ファイル・起動', (section) => this.RenderFileAndStartup(section));
		this.AddSection(NAVIGATION, SECTIONS, 'export', 'エクスポート', (section) => this.RenderExport(section));
		this.AddSection(NAVIGATION, SECTIONS, 'snippets', 'CSSスニペット', (section) => this.RenderSnippets(section));
		this.AddSection(NAVIGATION, SECTIONS, 'decorations', 'カスタム装飾', (section) => this.RenderCustomDecorations(section));
		this.AddSection(NAVIGATION, SECTIONS, 'contextMenu', '右クリック', (section) => this.RenderContextMenus(section));
		this.AddSection(NAVIGATION, SECTIONS, 'keyboard', 'キーボード', (section) => this.RenderKeyboard(section));
		this.AddSection(NAVIGATION, SECTIONS, 'data', 'データ・更新', (section) => this.RenderDataAndUpdate(section));

		LAYOUT.append(NAVIGATION, SECTIONS);

		// リセットとステータスを置くフッター
		const FOOTER          = document.createElement('footer');
		FOOTER.className      = 'tms-mde-settings-footer';
		// 全設定を既定へ戻すボタン。確認は resetAll 側で行う
		const RESET_ALL       = document.createElement('button');
		RESET_ALL.type        = 'button';
		RESET_ALL.className   = 'tms-mde-settings-danger';
		RESET_ALL.textContent = 'すべてリセット';
		// クリックで全項目を既定へ戻す。失敗してもダイアログは開いたまま
		RESET_ALL.addEventListener('click', () => void this.ResetAll());
		FOOTER.append(RESET_ALL, this.STATUS);

		this.CONTENT.append(HEADER, LAYOUT, FOOTER);
		this.ActivateSection('appearance');
	}

	/**
	 * 左のナビと右の節を 1 つ足す
	 * ナビを押すとその節だけを表示する
	 * @param navigation - 節のボタンを足すナビ
	 * @param sections - 節の本体を足す領域
	 * @param id - 節の識別子。表示の切り替えに使う
	 * @param label - ナビに出す名前
	 * @param renderer - 節の中身を作る関数。引数はその節の要素
	 */
	private AddSection(navigation: HTMLElement, sections: HTMLElement, id: string, label: string, renderer: (section: HTMLElement) => void): void {
		// この節を表示するナビボタン
		const BUTTON           = document.createElement('button');
		BUTTON.type            = 'button';
		BUTTON.className       = 'tms-mde-settings-nav-button';
		BUTTON.dataset.section = id;
		BUTTON.textContent     = label;
		// クリックでこの節だけを表示する。他の節は隠す
		BUTTON.addEventListener('click', () => this.ActivateSection(id));
		navigation.appendChild(BUTTON);

		// この節の本体。最初は隠す
		const SECTION           = document.createElement('section');
		SECTION.className       = 'tms-mde-settings-section';
		SECTION.dataset.section = id;
		SECTION.hidden          = true;
		// 節の見出し。ナビの名前と同じ文言
		const HEADING           = document.createElement('h3');
		HEADING.textContent     = label;
		SECTION.appendChild(HEADING);
		renderer(SECTION);
		sections.appendChild(SECTION);
	}

	/**
	 * 指定した節だけを表示し、ナビの押下状態を合わせる
	 * @param id - 表示する節の識別子
	 */
	private ActivateSection(id: string): void {
		// 表示領域とaria-currentを同じ条件で更新し、見た目と読み上げ状態を一致させる
		this.CONTENT.querySelectorAll<HTMLElement>('.tms-mde-settings-section').forEach((section) => {
			section.hidden = section.dataset.section !== id;
		});
		this.CONTENT.querySelectorAll<HTMLButtonElement>('.tms-mde-settings-nav-button').forEach((button) => {
			// このボタンが選ばれた節か。違う節は aria-current を false にする
			const ACTIVE = button.dataset.section === id;
			button.classList.toggle('is-active', ACTIVE);
			button.setAttribute('aria-current', ACTIVE ? 'page' : 'false');
		});
	}

	// ----------------------------------------------
	// 設定項目
	// ----------------------------------------------

	/**
	 * テーマなど、見た目の入力を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderAppearance(section: HTMLElement): void {
		this.AddSelect(section, 'theme', 'テーマ', [
			['system', 'システム'],
			['dark', 'ダーク'],
			['light', 'ライト']
		]);
		this.AddText(section, 'editorFontFamily', 'エディタフォント');
		this.AddText(section, 'codeFontFamily', 'コードブロックフォント');
		this.AddNumber(section, 'editorFontSize', 'フォントサイズ', 8, 72);
		this.AddCheckbox(section, 'showLineNumbers', '行番号を表示する');
		this.AddCheckbox(section, 'showEolMarkers', '改行記号を表示する');
		this.AddCheckbox(section, 'wordWrap', '折り返し表示');
		this.AddCheckbox(section, 'outline.visible', '起動時にアウトラインを表示する');
		this.AddSelect(section, 'outline.side', 'アウトラインの位置', [
			['left', '左'],
			['right', '右']
		]);
	}

	/**
	 * 書き出しの入力を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderExport(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = 'HTMLファイルに付ける見出し一覧です。印刷とPDFでは表示しません。位置は出力HTML内の切り替えで閲覧者が選べます。';
		section.appendChild(DESCRIPTION);
		this.AddCheckbox(section, 'export.outline.enabled', 'HTML出力にアウトラインを含める');
	}

	/**
	 * フォント、折り返し、タブ幅など、編集の入力を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderEditor(section: HTMLElement): void {
		this.AddSelect(section, 'defaultViewMode', '既定の表示モード', [
			['live-preview', 'ライブプレビュー'],
			['source', 'ソース']
		]);
		this.AddNumber(section, 'tabSize', 'タブ幅', 1, 8);
		this.AddNumber(section, 'largeFileThresholdMb', 'ライブプレビュー無効化サイズ (MB)', 1, 100);
		this.AddCheckbox(section, 'loadRemoteImages', 'リモート画像を読み込む');
		this.RenderAttachmentFolder(section);
		this.RenderImageBorder(section);
		this.AddCheckbox(section, 'search.restoreCalloutFoldStateOnMove', '検索移動後にコールアウトの折りたたみを戻す');
		this.RenderDateTimeInsert(section);
	}

	/**
	 * 日付と時刻の挿入で使う書式の入力を、見出しと説明を付けて節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderDateTimeInsert(section: HTMLElement): void {
		// 日付と時刻の挿入の見出し
		const HEADING       = document.createElement('h4');
		HEADING.textContent = '日付と時刻の挿入';
		section.appendChild(HEADING);

		// 書式の記号の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = '「現在の日付を挿入」「現在の時刻を挿入」のショートカット（既定は Ctrl+; と Ctrl+:）で入れる文字列の書式です。記号は Java の DateTimeFormatter と同じで、yyyy（年）、yy（年の下2桁）、MM（月）、dd（日）、E または ddd（曜日。EEEE または dddd で「金曜日」）、HH（時・24時間制）、hh（時・12時間制）、a（午前／午後）、mm（分）、ss（秒）、SSS（ミリ秒）を使えます。YYYY と DD は yyyy と dd と同じに扱います。英字を文字のまま出すときは \'T\' のように \' で囲みます。';
		section.appendChild(DESCRIPTION);

		this.AddDateTimeFormat(section, 'insertDateFormat', '日付の書式');
		this.AddDateTimeFormat(section, 'insertTimeFormat', '時刻の書式');
	}

	/**
	 * 日付か時刻の書式の入力行を足す。入力欄の下に、いまの日時へ書式を当てはめた見本を出す
	 * 見本は打鍵のたびに書き直し、保存は入力を確定したときだけ行う。空欄で確定すると既定の書式に戻る
	 * @param section - 行を足す節
	 * @param key - 書式の設定キー
	 * @param label - 行のラベル
	 */
	private AddDateTimeFormat(section: HTMLElement, key: string, label: string): void {
		// 書式の入力欄。初期値は保持している設定値
		const INPUT        = document.createElement('input');
		INPUT.type         = 'text';
		INPUT.spellcheck   = false;
		INPUT.value        = String(this.GetValue(key) ?? '');
		// いまの日時へ書式を当てはめた見本
		const SAMPLE       = document.createElement('span');
		SAMPLE.className   = 'tms-mde-settings-date-time-sample';
		// 入力欄と見本をまとめる枠。行の入力列に置く
		const CONTROLS     = document.createElement('div');
		CONTROLS.className = 'tms-mde-settings-date-time-format';
		CONTROLS.append(INPUT, SAMPLE);

		/**
		 * 入力欄の書式を、呼んだ時点の日時へ当てはめて見本へ出す
		 * 打鍵と、保存やリセットのあとの syncControls が呼ぶ。空欄のときは既定に戻ることを出す
		 */
		const UPDATE_SAMPLE = (): void => {
			SAMPLE.textContent = INPUT.value === '' ? '見本: （空欄で確定すると既定の書式に戻ります）' : `見本: ${FormatDateTime(new Date(), INPUT.value)}`;
		};
		// 打鍵のたびに見本を書き直す。保存はしない
		INPUT.addEventListener('input', UPDATE_SAMPLE);
		// 入力を確定したときだけ、文字列のまま保存する
		INPUT.addEventListener('change', () => void this.SaveValue(key, INPUT.value, INPUT));

		this.AddControlRow(section, key, label, INPUT, CONTROLS);
		this.DATE_TIME_SAMPLE_UPDATERS.push(UPDATE_SAMPLE);
		UPDATE_SAMPLE();
	}

	/**
	 * 番号付きリストの採番ルールを、階層ごとの文字種と囲みの選択で節へ足す
	 * 選択を変えるとすぐ保存し、呼び出し側が開いている全タブへ反映する
	 * @param section - 入力を足す節
	 */
	private RenderListNumbering(section: HTMLElement): void {
		// 節の説明。変わるのは表示だけで、ファイルの番号は変わらないことを伝える
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = 'ライブプレビューとHTML出力・印刷で、番号付きリストの番号を階層ごとの表記で表示します。ファイルに書く番号は半角数字のままで、番号へキャレットを置くと数字に戻して編集できます。第9階層以降と、表記で表せない番号（0、丸数字の51以上など）は数字のまま表示します。';
		section.appendChild(DESCRIPTION);
		LIST_NUMBERING_LEVEL_KEYS.forEach((levelKey, index) => this.AddListNumberingRow(section, levelKey, index + 1));
	}

	/**
	 * 1 つの階層の行を足す。文字種と囲みの選択、見本、両方を既定へ戻すボタンを並べる
	 * @param section - 行を足す節
	 * @param levelKey - 採番ルールの階層キー。`level1` など
	 * @param levelNumber - 画面に出す階層の番号。1 始まり
	 */
	private AddListNumberingRow(section: HTMLElement, levelKey: keyof ListNumberingSettings, levelNumber: number): void {
		// 文字種の設定キー
		const KIND_KEY         = `listNumbering.${levelKey}.kind`;
		// 囲みの設定キー
		const ENCLOSURE_KEY    = `listNumbering.${levelKey}.enclosure`;
		// 行のラベル。リセットボタンの読み上げにも使う
		const LABEL_TEXT       = `第${levelNumber}階層`;
		// 文字種の選択
		const KIND_SELECT      = this.CreateListNumberingSelect(KIND_KEY, `${LABEL_TEXT}の文字種`, LIST_NUMBER_KIND_OPTIONS);
		// 囲みの選択
		const ENCLOSURE_SELECT = this.CreateListNumberingSelect(ENCLOSURE_KEY, `${LABEL_TEXT}の囲み`, LIST_NUMBER_ENCLOSURE_OPTIONS);
		// 1〜3 番の見本。保存後の値で書き直す
		const SAMPLE           = document.createElement('span');
		SAMPLE.className       = 'tms-mde-settings-list-numbering-sample';
		// 2 つの選択と見本をまとめる枠。行の入力列に置く
		const CONTROLS         = document.createElement('div');
		CONTROLS.className     = 'tms-mde-settings-list-numbering';
		CONTROLS.append(KIND_SELECT, ENCLOSURE_SELECT, SAMPLE);

		// 行の見出し
		const LABEL       = document.createElement('span');
		LABEL.className   = 'tms-mde-settings-label';
		LABEL.textContent = LABEL_TEXT;
		// 文字種と囲みの両方を既定へ戻すボタン
		const RESET       = document.createElement('button');
		RESET.type        = 'button';
		RESET.className   = 'tms-mde-settings-reset';
		RESET.textContent = 'リセット';
		RESET.setAttribute('aria-label', `${LABEL_TEXT}をリセット`);
		// クリックでこの階層の文字種と囲みを既定へ戻す。ボタンの送信は止める
		RESET.addEventListener('click', (event) => {
			event.preventDefault();
			void this.ResetListNumberingLevel(KIND_KEY, ENCLOSURE_KEY);
		});

		// 行全体。他の設定行と同じ 3 列にする
		const ROW     = document.createElement('div');
		ROW.className = 'tms-mde-settings-row';
		ROW.append(LABEL, CONTROLS, RESET);
		section.appendChild(ROW);
		this.BINDINGS.push({ key: KIND_KEY, control: KIND_SELECT }, { key: ENCLOSURE_KEY, control: ENCLOSURE_SELECT });

		/**
		 * 保持している設定から、この階層の 1〜3 番の見本を書き直す
		 * 保存とリセットのあとに syncControls が呼ぶ。表せない番号は数字で出す
		 */
		const UPDATE_SAMPLE = (): void => {
			// その階層のルール。保存値が欠けていれば既定で埋める
			const LEVEL        = ResolveListNumbering(this.settings.listNumbering)[levelKey];
			SAMPLE.textContent = `見本: ${[1, 2, 3].map((value) => FormatListNumberLabel(LEVEL, value) ?? String(value)).join(' ')} …`;
		};
		this.LIST_NUMBERING_SAMPLE_UPDATERS.push(UPDATE_SAMPLE);
		UPDATE_SAMPLE();
	}

	/**
	 * 採番ルールの選択を作り、変更でそのキーを保存する
	 * 行の組み立ては呼び出し側が行い、バインド一覧への登録もしない
	 * @param key - ドット区切りの設定キー
	 * @param label - 読み上げ用のラベル
	 * @param options - 値と表示名の組。並びがリストの順
	 * @returns 作った選択
	 */
	private CreateListNumberingSelect(key: string, label: string, options: ReadonlyArray<readonly [string, string]>): HTMLSelectElement {
		// 選択リスト。初期値は保持している設定値
		const SELECT = document.createElement('select');
		options.forEach(([value, text]) => {
			// 1 つの選択肢
			const OPTION       = document.createElement('option');
			OPTION.value       = value;
			OPTION.textContent = text;
			SELECT.appendChild(OPTION);
		});
		SELECT.value = String(this.GetValue(key));
		SELECT.setAttribute('aria-label', label);
		// 選択を変えたとき、その値を保存する
		SELECT.addEventListener('change', () => void this.SaveValue(key, SELECT.value, SELECT));
		return SELECT;
	}

	/**
	 * 1 つの階層の文字種と囲みを、順に既定へ戻す
	 * 片方のリセットに失敗しても、もう片方は試す。結果は状態行に出る
	 * @param kindKey - 文字種の設定キー
	 * @param enclosureKey - 囲みの設定キー
	 */
	private async ResetListNumberingLevel(kindKey: string, enclosureKey: string): Promise<void> {
		await this.ResetItem(kindKey);
		await this.ResetItem(enclosureKey);
	}

	/**
	 * 添付フォルダの入力と、フォルダを選ぶボタンを節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderAttachmentFolder(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = 'クリップボードから貼り付けた画像の保存先です。空欄のときはピクチャフォルダ配下の既定パスを使います。OneDrive 配下や UNC パスも指定できます。';
		section.appendChild(DESCRIPTION);

		// 保存先の行
		const ROW         = document.createElement('div');
		ROW.className     = 'tms-mde-settings-row';
		// 行の見出し
		const LABEL       = document.createElement('span');
		LABEL.className   = 'tms-mde-settings-label';
		LABEL.textContent = '貼り付け画像の保存先';
		// 保存先の入力欄。変えたら保存する
		const INPUT       = document.createElement('input');
		INPUT.type        = 'text';
		INPUT.value       = String(this.GetValue('attachmentFolder') ?? '');
		INPUT.placeholder = this.DEFAULT_ATTACHMENT_FOLDER;
		INPUT.setAttribute('aria-label', '貼り付け画像の保存先');
		// 入力を確定したときだけ保存する。打鍵の途中では保存しない
		INPUT.addEventListener('change', () => void this.SaveValue('attachmentFolder', INPUT.value, INPUT));
		// 行の右のボタンの欄
		const ACTIONS      = document.createElement('div');
		ACTIONS.className  = 'tms-mde-settings-row-actions';
		// 「参照」のボタン。フォルダを選ばせる
		const BROWSE       = document.createElement('button');
		BROWSE.type        = 'button';
		BROWSE.textContent = '参照';
		// クリックでフォルダ選択を開き、選ばれたパスを入力へ入れる
		BROWSE.addEventListener('click', () => void this.PickAttachmentFolder(INPUT));
		// 「リセット」のボタン。既定の保存先へ戻す
		const RESET       = document.createElement('button');
		RESET.type        = 'button';
		RESET.className   = 'tms-mde-settings-reset';
		RESET.textContent = 'リセット';
		RESET.setAttribute('aria-label', '貼り付け画像の保存先をリセット');
		// クリックで保存先を既定へ戻す。ボタンの送信は止める
		RESET.addEventListener('click', (event) => {
			event.preventDefault();
			void this.ResetItem('attachmentFolder');
		});
		ACTIONS.append(BROWSE, RESET);
		ROW.append(LABEL, INPUT, ACTIONS);
		section.appendChild(ROW);
		this.BINDINGS.push({ key: 'attachmentFolder', control: INPUT });
	}

	/**
	 * 画像枠線の太さと色の入力を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderImageBorder(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = 'ライブプレビューの画像に付ける枠線です。ホバー時の色を空欄にすると、テーマのアクセント色を使います。太さ 0 で枠線を非表示にできます。';
		section.appendChild(DESCRIPTION);
		this.AddNumber(section, 'imageBorder.width', '画像の枠線の太さ (px)', 0, 8);
		this.AddColor(section, 'imageBorder.color', '画像の枠線の色');
		this.AddNumber(section, 'imageBorder.hoverWidth', 'ホバー時の枠線の太さ (px)', 0, 16);
		this.AddColor(section, 'imageBorder.hoverColor', 'ホバー時の枠線の色', {
			allowEmpty: true,
			emptyPlaceholder: 'テーマのアクセント',
			pickerFallback: '#2563eb'
		});
	}

	/**
	 * フォルダ選択を C# に頼み、選んだパスを入力へ書く
	 * キャンセルしたときは入力を変えない
	 * @param input - 選んだパスを書き込む入力
	 */
	private async PickAttachmentFolder(input: HTMLInputElement): Promise<void> {
		try {
			// フォルダを選んだ結果
			const RESULT = await InvokeBridge<PickFolderResult>(BRIDGE_METHOD.shellPickFolder);
			// 取り消したか、パスが無い
			if (RESULT.canceled || !RESULT.path) {
				return;
			}

			await this.SaveValue('attachmentFolder', RESULT.path, input);
		} catch (error) {
			this.SetStatus(this.FormatError(error), true);
		}
	}

	/**
	 * 新規ファイルの文字コードと改行の入力を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderSave(section: HTMLElement): void {
		this.AddSelect(section, 'newFileEncoding', '新規ファイルの文字コード', [
			['utf8', 'UTF-8'],
			['utf8Bom', 'UTF-8 (BOM)'],
			['cp932', 'CP932'],
			['utf16Le', 'UTF-16LE']
		]);
		this.AddSelect(section, 'newFileEol', '新規ファイルの改行コード', [
			['crlf', 'CRLF'],
			['lf', 'LF']
		]);
	}

	/**
	 * 外部変更、ウィンドウの開き方、起動時の復元の入力を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderFileAndStartup(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = 'インスタンスモードの変更は次回起動時から反映されます。';
		section.appendChild(DESCRIPTION);
		this.AddSelect(section, 'externalChangeBehavior', '外部変更時の挙動（未編集時）', [
			['auto-reload', '自動で再読込'],
			['confirm', '確認する']
		]);
		this.AddSelect(section, 'instanceMode', 'インスタンスモード（次回起動から）', [
			['single-instance', '単一インスタンス'],
			['new-window', '常に新しいウィンドウ']
		]);
		this.AddCheckbox(section, 'restoreSessionOnStartup', '起動時に前回開いていたタブを復元する');
		this.AddCheckbox(section, 'closeAppWhenLastTabClosed', '最後のタブを閉じたらアプリを終了する');
		this.RenderExternalBrowser(section);
	}

	/**
	 * 外部リンクを開くブラウザの入力を節へ足す
	 * カスタム以外のときはコマンド欄を隠す
	 * @param section - 入力を足す節
	 */
	private RenderExternalBrowser(section: HTMLElement): void {
		// この欄の補足
		const NOTE       = document.createElement('p');
		NOTE.className   = 'tms-mde-settings-description';
		NOTE.textContent = 'Markdownリンクの http(s) URL を開くブラウザを指定します。';
		section.appendChild(NOTE);

		this.AddSelect(section, 'externalBrowser.mode', '外部リンクの起動ブラウザ', [
			['default', '既定のブラウザ'],
			['custom', 'カスタム']
		]);
		this.externalBrowserCommandRow   = this.AddText(section, 'externalBrowser.customCommand', 'カスタム起動コマンド');
		this.externalBrowserCommandInput = this.externalBrowserCommandRow.querySelector<HTMLInputElement>('input');
		this.externalBrowserCommandInput?.setAttribute('placeholder', 'firefox.exe -p "MyProfile_profile1"');
		this.UpdateExternalBrowserCommandVisibility();
	}

	/**
	 * CSS スニペットの一覧と、再読込、フォルダを開く操作を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderSnippets(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = 'dataDir の snippets フォルダにある .css ファイルのうち、一覧で有効にしたファイルをWeb UI全体へ適用します。ファイルを追加・変更した後は再読み込みしてください。';
		section.appendChild(DESCRIPTION);
		this.snippetDirectoryPath           = document.createElement('p');
		this.snippetDirectoryPath.className = 'tms-mde-settings-description';
		section.appendChild(this.snippetDirectoryPath);
		this.snippetError           = document.createElement('p');
		this.snippetError.className = 'tms-mde-settings-description';
		section.appendChild(this.snippetError);
		this.UpdateSnippetDirectoryInfo();

		// スニペットの操作のボタンの欄
		const TOOLBAR             = document.createElement('div');
		TOOLBAR.className         = 'tms-mde-settings-toolbar';
		// 「再読み込み」のボタン
		const RELOAD_BUTTON       = document.createElement('button');
		RELOAD_BUTTON.type        = 'button';
		RELOAD_BUTTON.textContent = '再読み込み';
		// クリックでスニペット一覧を読み直し、画面へ入れ替える
		RELOAD_BUTTON.addEventListener('click', () => void this.ReloadSnippets());
		// 「フォルダを開く」のボタン
		const OPEN_BUTTON       = document.createElement('button');
		OPEN_BUTTON.type        = 'button';
		OPEN_BUTTON.textContent = 'フォルダを開く';
		// クリックでスニペットフォルダをエクスプローラーで開く
		OPEN_BUTTON.addEventListener('click', () => void this.OpenSnippetsFolder());
		// 「すべて無効にする」のボタン
		const RESET_BUTTON       = document.createElement('button');
		RESET_BUTTON.type        = 'button';
		RESET_BUTTON.textContent = 'すべて無効にする';
		// クリックでスニペット全体の有効設定を既定へ戻す
		RESET_BUTTON.addEventListener('click', () => void this.ResetItem('cssSnippets.enabled'));
		TOOLBAR.append(RELOAD_BUTTON, OPEN_BUTTON, RESET_BUTTON);

		this.snippetsList           = document.createElement('div');
		this.snippetsList.className = 'tms-mde-settings-snippets';
		section.append(TOOLBAR, this.snippetsList);
		this.RenderSnippetList();
	}

	// ----------------------------------------------
	// カスタム装飾
	// ----------------------------------------------

	/**
	 * カスタム装飾の一覧と追加ボタンを節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderCustomDecorations(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = '正規表現に一致した文字列へCSSクラスを付け、ライブプレビューで独自のインライン装飾を表示します。';
		// 書き方の例
		const EXAMPLE           = document.createElement('p');
		EXAMPLE.className       = 'tms-mde-settings-description';
		EXAMPLE.textContent     = '例：pattern「_v(.+?)_v」、区切り記号を隠す、CSSクラス「tms-custom-1」を設定すると、_v装飾サンプル文字列_v の「装飾サンプル文字列」が装飾対象になります。表示スタイルはCSSスニペットの「.tms-custom-1」に定義し、CSSスニペット画面でそのファイルを有効にして再読み込みしてください。';

		// ルールの操作のボタンの欄
		const TOOLBAR          = document.createElement('div');
		TOOLBAR.className      = 'tms-mde-settings-toolbar';
		// 「ルールを追加」のボタン
		const ADD_BUTTON       = document.createElement('button');
		ADD_BUTTON.type        = 'button';
		ADD_BUTTON.textContent = 'ルールを追加';
		// クリックで無効の新規ルールを末尾へ足して保存する
		ADD_BUTTON.addEventListener('click', () => void this.AddCustomDecoration());
		this.decorationAddButton = ADD_BUTTON;
		TOOLBAR.appendChild(ADD_BUTTON);

		this.decorationsList           = document.createElement('div');
		this.decorationsList.className = 'tms-mde-settings-decorations';
		section.append(DESCRIPTION, EXAMPLE, TOOLBAR, this.decorationsList);
		this.RenderCustomDecorationList();
	}

	/**
	 * 装飾ルールごとの入力を、いまの配列から描き直す
	 */
	private RenderCustomDecorationList(): void {
		// 一覧の枠がまだ無い
		if (!this.decorationsList) {
			return;
		}

		// 追加・削除でインデックスが変わるため、部分更新せず一覧とdata属性をまとめて再生成する
		this.decorationsList.innerHTML = '';
		// ルールが無ければ、その旨を出す
		if (this.customDecorations.length === 0) {
			// ルールが無い旨の文
			const EMPTY       = document.createElement('p');
			EMPTY.className   = 'tms-mde-settings-description';
			EMPTY.textContent = 'カスタム装飾ルールはありません。「ルールを追加」から作成できます。';
			this.decorationsList.appendChild(EMPTY);
			return;
		}

		this.customDecorations.forEach((rule, index) => {
			// 1 件のルールの枠
			const CARD         = document.createElement('fieldset');
			CARD.className     = 'tms-mde-settings-decoration';
			// 枠の見出し。何件目かと名前
			const LEGEND       = document.createElement('legend');
			LEGEND.textContent = `ルール ${index + 1}`;

			// 枠の上の欄。有効のチェックと削除のボタン
			const HEADER            = document.createElement('div');
			HEADER.className        = 'tms-mde-settings-decoration-header';
			// 「有効」のチェックの囲み
			const ENABLED_LABEL     = document.createElement('label');
			ENABLED_LABEL.className = 'tms-mde-settings-decoration-check';
			// 「有効」のチェック。変えたら保存する
			const ENABLED           = document.createElement('input');
			ENABLED.type            = 'checkbox';
			ENABLED.checked         = rule.enabled !== false;
			// チェックの変更でそのルールの有効だけを保存する
			ENABLED.addEventListener(
				'change',
				() =>
					void this.ChangeCustomDecoration(
						index,
						{
							enabled: ENABLED.checked
						},
						ENABLED
					)
			);
			ENABLED_LABEL.append(ENABLED, document.createTextNode('有効'));
			// 「削除」のボタン
			const REMOVE       = document.createElement('button');
			REMOVE.type        = 'button';
			REMOVE.className   = 'tms-mde-settings-danger';
			REMOVE.textContent = '削除';
			// クリックでこのルールを一覧から外して保存する
			REMOVE.addEventListener('click', () => void this.RemoveCustomDecoration(index));
			HEADER.append(ENABLED_LABEL, REMOVE);

			// 名前、正規表現、CSS クラスの入力欄の並び
			const FIELDS     = document.createElement('div');
			FIELDS.className = 'tms-mde-settings-decoration-fields';
			FIELDS.append(this.CreateDecorationTextField(index, 'name', 'ルール名', rule.name, '例：下線'), this.CreateDecorationTextField(index, 'pattern', '正規表現', rule.pattern, '例：_v(.+?)_v'), this.CreateDecorationTextField(index, 'cssClass', 'CSSクラス', rule.cssClass, '例：tms-custom-1'));

			// 「区切りを隠す」のチェックの囲み
			const HIDE_LABEL     = document.createElement('label');
			HIDE_LABEL.className = 'tms-mde-settings-decoration-check';
			// 「区切りを隠す」のチェック。変えたら保存する
			const HIDE           = document.createElement('input');
			HIDE.type            = 'checkbox';
			HIDE.checked         = Boolean(rule.hideDelimiters);
			// チェックの変更で区切りを隠すかだけを保存する
			HIDE.addEventListener(
				'change',
				() =>
					void this.ChangeCustomDecoration(
						index,
						{
							hideDelimiters: HIDE.checked
						},
						HIDE
					)
			);
			HIDE_LABEL.append(HIDE, document.createTextNode('最初のキャプチャグループの前後にある区切り記号を隠す'));

			// このルールの補足
			const NOTE       = document.createElement('p');
			NOTE.className   = 'tms-mde-settings-description';
			NOTE.textContent = '最初のキャプチャグループ (...) が装飾対象です。キャプチャグループがない場合は一致全体を装飾します。';
			CARD.append(LEGEND, HEADER, FIELDS, HIDE_LABEL, NOTE);
			this.decorationsList?.appendChild(CARD);
		});
	}

	/**
	 * 装飾ルールの 1 項目を編集するテキスト入力を作る
	 * 変更は検証してから保存する
	 * @param index - ルール配列の位置。0 始まり
	 * @param field - 編集する項目。名前、正規表現、CSS クラスのいずれか
	 * @param labelText - 入力のラベル
	 * @param value - 開いたときの文字列
	 * @param placeholder - 空のときに示す例
	 * @returns ラベルと入力を含む要素
	 */
	private CreateDecorationTextField(index: number, field: 'name' | 'pattern' | 'cssClass', labelText: string, value: string, placeholder: string): HTMLLabelElement {
		// 入力欄の囲み
		const LABEL                   = document.createElement('label');
		LABEL.className               = 'tms-mde-settings-decoration-field';
		// 入力欄の見出し
		const CAPTION                 = document.createElement('span');
		CAPTION.textContent           = labelText;
		// 入力欄。変えたら保存する
		const INPUT                   = document.createElement('input');
		INPUT.type                    = 'text';
		INPUT.value                   = value;
		INPUT.placeholder             = placeholder;
		INPUT.dataset.decorationIndex = String(index);
		INPUT.dataset.decorationField = field;
		INPUT.setAttribute('aria-label', `${index + 1}件目の${labelText}`);
		// 正規表現と CSS クラスの欄は、コード用の見た目にする
		if (field === 'pattern' || field === 'cssClass') {
			INPUT.className = 'tms-mde-settings-decoration-code';
		}
		// 入力を確定したときだけ、この欄の値をルールへ保存する
		INPUT.addEventListener(
			'change',
			() =>
				void this.ChangeCustomDecoration(
					index,
					{
						[field]: INPUT.value
					},
					INPUT
				)
		);
		LABEL.append(CAPTION, INPUT);
		return LABEL;
	}

	/**
	 * 既存と重ならない新しい無効ルールを足し、保存する
	 */
	private async AddCustomDecoration(): Promise<void> {
		// 新しいルールを末尾に足した一覧
		const NEXT  = [...this.customDecorations, CreateNewCustomDecorationRule(this.customDecorations)];
		// 保存できたか
		const SAVED = await this.SaveCustomDecorations(NEXT, true);
		// 保存できたら、足したルールの名前の欄へフォーカスを移す
		if (SAVED) {
			// 保存成功後、新規ルールの名前をすぐ入力できる位置へフォーカスを移す
			const INPUTS = this.decorationsList?.querySelectorAll<HTMLInputElement>('[data-decoration-field="name"]');
			// 足したルールの名前の欄
			const INPUT  = INPUTS?.item(INPUTS.length - 1);
			INPUT?.focus();
			INPUT?.select();
		}
	}

	/**
	 * 指定位置のルールを除いて保存する
	 * @param index - 除くルールの位置。0 始まり
	 */
	private async RemoveCustomDecoration(index: number): Promise<void> {
		// 削除するルール
		const RULE = this.customDecorations[index];
		// ルールが無いか、確認で取り消した
		if (!RULE || !window.confirm(`カスタム装飾ルール「${RULE.name || `ルール ${index + 1}`}」を削除しますか？`)) {
			return;
		}

		// そのルールを除いた一覧
		const NEXT = this.customDecorations.filter((_, currentIndex) => currentIndex !== index);
		await this.SaveCustomDecorations(NEXT, true);
	}

	/**
	 * 1 件のルールへ変更を重ね、検証して保存する
	 * 検証に失敗したときは入力へエラーを出し、保存しない
	 * @param index - 変更するルールの位置。0 始まり
	 * @param patch - 上書きする項目だけを持つ部分
	 * @param control - 失敗したときにエラーを出す入力
	 */
	private async ChangeCustomDecoration(index: number, patch: Partial<CustomDecorationRule>, control: HTMLInputElement): Promise<void> {
		// そのルールだけ変えた一覧
		const NEXT = this.customDecorations.map((rule, currentIndex) => (currentIndex === index ? { ...rule, ...patch } : rule));
		await this.SaveCustomDecorations(NEXT, false, control);
	}

	/**
	 * 装飾ルールを検証し、通れば C# へ保存して画面へ返す
	 * 検証エラーがあるときは保存せず false
	 * @param next - 保存したいルール。無効なものも含む
	 * @param rerender - 成功後に一覧を描き直すか
	 * @param focusControl - 再描画後にフォーカスを戻す入力。不要なら省略
	 * @returns 保存できたとき true
	 */
	private async SaveCustomDecorations(next: CustomDecorationRule[], rerender: boolean, focusControl?: HTMLInputElement): Promise<boolean> {
		// 入力値を先に画面へ反映し、検証・保存に失敗した場合だけpreviousへ戻す
		const PREVIOUS         = this.customDecorations;
		this.customDecorations = next;
		// 描き直す指定なら、一覧を描き直す
		if (rerender) {
			this.RenderCustomDecorationList();
		}

		// 検証の誤り
		const ERRORS = ValidateCustomDecorationRules(next);
		this.MarkCustomDecorationErrors(ERRORS);
		// 誤りがあれば保存しない
		if (ERRORS.length > 0) {
			// 不正な正規表現やCSSクラスはネイティブ側へ送らず、最初の修正箇所を案内する
			this.SetStatus(`ルール ${ERRORS[0]!.index + 1}: ${ERRORS[0]!.message}`, true);
			return false;
		}

		this.SetDecorationControlsDisabled(true);
		this.SetStatus('カスタム装飾ルールを保存中...');
		try {
			// 保存する形にそろえたルール
			const NORMALIZED = NormalizeCustomDecorationRules(next);
			// 保存した結果
			const RESULT     = await InvokeBridge<SaveConfigResponse>(BRIDGE_METHOD.configUpdate, {
				customDecorations: NORMALIZED
			});
			// 保存できなかった
			if (!RESULT.success || !RESULT.config) {
				throw new Error(RESULT.message ?? 'カスタム装飾ルールを保存できませんでした。');
			}
			this.customDecorations = RESULT.config.customDecorations.map((rule) => ({ ...rule }));
			this.OPTIONS.OnCustomDecorationsApplied(RESULT.config.customDecorations);
			this.SetStatus('カスタム装飾ルールを保存しました。');
			return true;
		} catch (error) {
			// 保存済み状態と表示状態が食い違わないよう、楽観更新した配列を復元する
			this.customDecorations = PREVIOUS;
			// 描き直す指定なら、元の一覧で描き直す
			if (rerender) {
				this.RenderCustomDecorationList();
			}
			this.SetStatus(this.FormatError(error), true);
			return false;
		} finally {
			this.SetDecorationControlsDisabled(false);
			// フォーカスを戻す入力が画面に残っていれば戻す
			if (focusControl && document.contains(focusControl)) {
				focusControl.focus();
			}
		}
	}

	/**
	 * 検証エラーを、対応する入力のタイトルと状態行へ出す
	 * @param errors - ルール位置と項目を持つ検証エラー
	 */
	private MarkCustomDecorationErrors(errors: ReturnType<typeof ValidateCustomDecorationRules>): void {
		// 前回の検証結果を消してから、現在のエラーだけをaria属性とツールチップへ反映する
		this.decorationsList?.querySelectorAll<HTMLInputElement>('[data-decoration-field]').forEach((input) => {
			input.removeAttribute('aria-invalid');
			input.removeAttribute('title');
		});
		errors.forEach((error) => {
			// 誤りのある入力欄
			const INPUT = this.decorationsList?.querySelector<HTMLInputElement>(`[data-decoration-index="${error.index}"][data-decoration-field="${error.field}"]`);
			INPUT?.setAttribute('aria-invalid', 'true');
			INPUT?.setAttribute('title', error.message);
		});
	}

	/**
	 * 保存中は装飾の入力と追加ボタンを触れなくする
	 * @param disabled - true で入力を止める
	 */
	private SetDecorationControlsDisabled(disabled: boolean): void {
		// 「ルールを追加」のボタンがあれば、合わせて止める
		if (this.decorationAddButton) {
			this.decorationAddButton.disabled = disabled;
		}
		this.decorationsList?.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach((control) => {
			control.disabled = disabled;
		});
	}

	// ----------------------------------------------
	// キーボードとメニュー
	// ----------------------------------------------

	/**
	 * 変更できるショートカットと、固定のショートカットを節へ並べる
	 * @param section - 入力を足す節
	 */
	private RenderKeyboard(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = '入力欄を選択して、割り当てたいキーを押してください。競合やWindows予約キーは保存前に警告します。';
		section.appendChild(DESCRIPTION);

		KEYBINDING_DEFINITIONS.forEach((definition) => {
			// 設定の項目のキー
			const KEY       = `keybindings.${definition.key}`;
			// キーの組み合わせの欄。直接は書き換えさせない
			const INPUT     = document.createElement('input');
			INPUT.type      = 'text';
			INPUT.readOnly  = true;
			INPUT.className = 'tms-mde-shortcut-input';
			INPUT.value     = this.settings.keybindings[definition.key];
			INPUT.setAttribute('aria-label', `${definition.label}のキーバインド`);
			// フォーカスで全文を選択し、次のキーを割り当てとして受ける
			INPUT.addEventListener('focus', () => {
				INPUT.select();
				this.SetStatus('キーを入力してください。Escapeで設定画面を閉じます。');
			});
			// 押されたキーをショートカットとして解釈する。文字入力にはしない
			INPUT.addEventListener('keydown', (event) => {
				// ショートカット入力をエディタやブラウザ既定操作へ伝播させず、設定値としてだけ解釈する
				event.preventDefault();
				event.stopPropagation();
				// Escape は割り当てにせず、設定画面を閉じる
				if (event.key === 'Escape') {
					this.Close();
					return;
				}
				// 保存できるキー名。修飾だけや保存できないキーは null
				const SHORTCUT = ShortcutFromKeyboardEvent(event);
				// 保存名があるときだけ割り当てを書く。null は無視する
				if (SHORTCUT) {
					void this.SaveKeybinding(definition, SHORTCUT, INPUT);
				}
			});
			this.AddControlRow(section, KEY, definition.label, INPUT);
		});
	}

	/**
	 * エディタとタブの右クリックメニューの編集を節へ足す
	 * @param section - 入力を足す節
	 */
	private RenderContextMenus(section: HTMLElement): void {
		// この欄の説明文
		const DESCRIPTION       = document.createElement('p');
		DESCRIPTION.className   = 'tms-mde-settings-description';
		DESCRIPTION.textContent = '右クリックメニューの項目を表示・非表示にし、上へ／下へボタンで並べ替えられます。区切り線も移動できます。';
		section.appendChild(DESCRIPTION);

		this.CreateContextMenuEditor(section, 'editor', 'エディタ内');
		this.CreateContextMenuEditor(section, 'tab', 'タブ');

		// 「右クリックメニューを既定値へ戻す」のボタン
		const RESET       = document.createElement('button');
		RESET.type        = 'button';
		RESET.textContent = '右クリックメニューを既定値へ戻す';
		// クリックでエディタとタブの並びと非表示を既定へ戻す
		RESET.addEventListener('click', () => void this.ResetContextMenus(RESET));
		section.appendChild(RESET);
	}

	/**
	 * 1 種類のメニューについて、表示と順序を編集する一覧を作る
	 * @param section - 一覧を足す節
	 * @param kind - エディタかタブか
	 * @param headingText - 一覧の上に出す見出し
	 */
	private CreateContextMenuEditor(section: HTMLElement, kind: ContextMenuKind, headingText: string): void {
		// メニューの見出し
		const HEADING       = document.createElement('h4');
		HEADING.textContent = headingText;
		// メニューの項目の一覧の枠
		const LIST          = document.createElement('div');
		LIST.className      = 'tms-mde-settings-context-menu-list';
		LIST.setAttribute('aria-label', `${headingText}の右クリックメニュー項目`);
		this.CONTEXT_MENU_LISTS.set(kind, LIST);
		section.append(HEADING, LIST);
		this.RenderContextMenuList(kind);
	}

	/**
	 * 指定した種類のメニュー項目を、いまの順序で描き直す
	 * @param kind - 描き直すメニューの種類
	 */
	private RenderContextMenuList(kind: ContextMenuKind): void {
		// このメニューの一覧の枠
		const LIST = this.CONTEXT_MENU_LISTS.get(kind);
		// 枠が無い
		if (!LIST) {
			return;
		}

		// 順序配列を表示の基準にし、非表示配列はチェック状態へ投影する
		LIST.innerHTML     = '';
		// 項目の並び
		const ORDER        = kind === 'editor' ? this.settings.contextMenu.editorOrder : this.settings.contextMenu.tabOrder;
		// 隠す項目
		const HIDDEN_ITEMS = new Set(kind === 'editor' ? this.settings.contextMenu.editorHidden : this.settings.contextMenu.tabHidden);
		ORDER.forEach((itemId, index) => {
			// 1 つの項目の行
			const ROW       = document.createElement('div');
			ROW.className   = 'tms-mde-settings-context-menu-item';
			// 「表示する」のチェック。変えたら保存する
			const VISIBLE   = document.createElement('input');
			VISIBLE.type    = 'checkbox';
			VISIBLE.checked = !HIDDEN_ITEMS.has(itemId);
			VISIBLE.setAttribute('aria-label', `${CONTEXT_MENU_ITEM_LABELS[itemId] ?? itemId}を表示`);
			// チェックの変更で、その項目の表示と非表示を保存する
			VISIBLE.addEventListener('change', () => void this.SetContextMenuItemVisible(kind, itemId, VISIBLE.checked, VISIBLE));
			// 項目の名前
			const LABEL       = document.createElement('span');
			LABEL.className   = 'tms-mde-settings-context-menu-label';
			LABEL.textContent = CONTEXT_MENU_ITEM_LABELS[itemId] ?? itemId;
			// 区切り線の項目には、区切り線の印を付ける
			if (IsContextMenuSeparator(itemId)) {
				ROW.classList.add('is-separator');
			}

			// 並べ替えのボタンの欄
			const ACTIONS     = document.createElement('div');
			ACTIONS.className = 'tms-mde-settings-context-menu-actions';
			// 「上へ」のボタン
			const UP          = document.createElement('button');
			UP.type           = 'button';
			UP.textContent    = '上へ';
			UP.disabled       = index === 0;
			UP.setAttribute('aria-label', `${LABEL.textContent}を上へ移動`);
			// クリックでこの項目を一つ上へ動かす。先頭ではボタン自体が無効
			UP.addEventListener('click', () => void this.MoveContextMenuItem(kind, itemId, -1, UP));
			// 「下へ」のボタン
			const DOWN       = document.createElement('button');
			DOWN.type        = 'button';
			DOWN.textContent = '下へ';
			DOWN.disabled    = index === ORDER.length - 1;
			DOWN.setAttribute('aria-label', `${LABEL.textContent}を下へ移動`);
			// クリックでこの項目を一つ下へ動かす。末尾ではボタン自体が無効
			DOWN.addEventListener('click', () => void this.MoveContextMenuItem(kind, itemId, 1, DOWN));
			ACTIONS.append(UP, DOWN);
			ROW.append(VISIBLE, LABEL, ACTIONS);
			LIST.appendChild(ROW);
		});
	}

	/**
	 * メニュー項目の表示を切り替え、保存する
	 * 保存に失敗したときはチェックを元へ戻す
	 * @param kind - エディタかタブか
	 * @param itemId - 切り替える項目 ID
	 * @param visible - 表示するなら true
	 * @param control - 失敗したときに戻すチェックボックス
	 */
	private async SetContextMenuItemVisible(kind: ContextMenuKind, itemId: string, visible: boolean, control: HTMLInputElement): Promise<void> {
		// 今の設定を写したもの。ここを変えて保存する
		const NEXT       = this.CloneContextMenuSettings();
		// 隠す項目のキー。エディタかタブか
		const HIDDEN_KEY = kind === 'editor' ? 'editorHidden' : 'tabHidden';
		// 隠す項目
		const HIDDEN     = new Set(NEXT[HIDDEN_KEY]);
		// 表示するなら隠す項目から除き、隠すなら加える
		if (visible) HIDDEN.delete(itemId);
		else HIDDEN.add(itemId);
		NEXT[HIDDEN_KEY] = [...HIDDEN];
		await this.SaveContextMenuSettings(NEXT, control);
	}

	/**
	 * メニュー項目を 1 つ上下へ動かし、保存する
	 * 端より外へは動かない。失敗したときは一覧を描き直す
	 * @param kind - エディタかタブか
	 * @param itemId - 動かす項目 ID
	 * @param direction - -1 は上、1 は下
	 * @param control - 保存中に無効にするボタン
	 */
	private async MoveContextMenuItem(kind: ContextMenuKind, itemId: string, direction: -1 | 1, control: HTMLButtonElement): Promise<void> {
		// 今の設定を写したもの。ここを変えて保存する
		const NEXT      = this.CloneContextMenuSettings();
		// 並びのキー。エディタかタブか
		const ORDER_KEY = kind === 'editor' ? 'editorOrder' : 'tabOrder';
		NEXT[ORDER_KEY] = MoveContextMenuItem(NEXT[ORDER_KEY], itemId, direction);
		await this.SaveContextMenuSettings(NEXT, control);
	}

	/**
	 * 右クリックメニューを既定の並びへ戻し、保存する
	 * @param control - 保存中に無効にするボタン
	 */
	private async ResetContextMenus(control: HTMLButtonElement): Promise<void> {
		await this.SaveContextMenuSettings(CreateDefaultContextMenuSettings(), control, '右クリックメニューを既定値へ戻しました。');
	}

	/**
	 * 右クリックメニューの並びと非表示を C# へ保存する
	 * 失敗したときは状態行へ理由を出し、呼び出し側が一覧を戻す
	 * @param next - 保存するメニュー設定
	 * @param control - 保存中に無効にする入力かボタン
	 * @param successMessage - 成功時に状態行へ出す文言。省略時はメニューを保存した旨
	 */
	private async SaveContextMenuSettings(next: ContextMenuSettings, control: HTMLInputElement | HTMLButtonElement, successMessage = '右クリックメニュー設定を保存しました。'): Promise<void> {
		// 連打による保存競合を防ぎ、応答後は正規化済み設定から両メニューを再描画する
		control.disabled = true;
		this.SetStatus('右クリックメニュー設定を保存中...');
		try {
			this.settings             = await this.UpdateSettings({ contextMenu: next });
			this.settings.contextMenu = NormalizeContextMenuSettings(this.settings.contextMenu);
			this.RenderContextMenuList('editor');
			this.RenderContextMenuList('tab');
			this.SetStatus(successMessage);
		} catch (error) {
			// 失敗時もローカル設定を正として描画し直し、操作前のチェック・順序へ戻す
			this.RenderContextMenuList('editor');
			this.RenderContextMenuList('tab');
			this.SetStatus(this.FormatError(error), true);
		} finally {
			control.disabled = false;
		}
	}

	/**
	 * 編集で元の配列を壊さないよう、メニュー設定を複製する
	 * @returns 並びと非表示をコピーした設定
	 */
	private CloneContextMenuSettings(): ContextMenuSettings {
		// 正規化した今の設定
		const SOURCE = NormalizeContextMenuSettings(this.settings.contextMenu);
		return {
			editorOrder: [...SOURCE.editorOrder],
			editorHidden: [...SOURCE.editorHidden],
			tabOrder: [...SOURCE.tabOrder],
			tabHidden: [...SOURCE.tabHidden]
		};
	}

	// ----------------------------------------------
	// データと更新
	// ----------------------------------------------

	/**
	 * データディレクトリと、更新確認の入力を節へ足す
	 * ポータブル起動ではディレクトリの移動を出さない
	 * @param section - 入力を足す節
	 */
	private RenderDataAndUpdate(section: HTMLElement): void {
		// ポータブル版は、保存先の説明と更新の確認だけを出す
		if (this.IS_PORTABLE) {
			// ポータブル版の補足
			const NOTE       = document.createElement('p');
			NOTE.className   = 'tms-mde-settings-description';
			NOTE.textContent = 'ポータブル版では、設定・ログは TmsMdEditor.exe と同じ階層の data フォルダへ保存します。保存先は変更できません。';
			section.appendChild(NOTE);
			this.AddCheckbox(section, 'update.checkOnStartup', '起動時に更新を確認する');
			return;
		}

		// データの保存先の行
		const DATA_DIR_ROW          = document.createElement('div');
		DATA_DIR_ROW.className      = 'tms-mde-settings-row';
		// 行の見出し
		const LABEL                 = document.createElement('span');
		LABEL.className             = 'tms-mde-settings-label';
		LABEL.textContent           = 'データ保存先 (dataDir)';
		this.dataDirInput           = document.createElement('input');
		this.dataDirInput.type      = 'text';
		this.dataDirInput.readOnly  = true;
		this.dataDirInput.value     = this.dataDirInfo.dataDir;
		this.dataDirInput.className = 'tms-mde-settings-path';
		this.dataDirInput.setAttribute('aria-label', '現在のデータ保存先');
		// 行の右のボタンの欄
		const ACTIONS      = document.createElement('div');
		ACTIONS.className  = 'tms-mde-settings-row-actions';
		// 「参照」のボタン。保存先のフォルダを選ばせる
		const BROWSE       = document.createElement('button');
		BROWSE.type        = 'button';
		BROWSE.textContent = '参照';
		// クリックでデータフォルダの選択を開く
		BROWSE.addEventListener('click', () => void this.ChangeDataDir());
		// 「既定値へ戻す」のボタン。既定の保存先と同じときは押せない
		const RESET       = document.createElement('button');
		RESET.type        = 'button';
		RESET.textContent = '既定値へ戻す';
		RESET.disabled    = this.dataDirInfo.dataDir.toLowerCase() === this.dataDirInfo.defaultDataDir.toLowerCase();
		// クリックでデータフォルダを既定の場所へ戻す。既定と同じときはボタンが無効
		RESET.addEventListener('click', () => void this.ResetDataDir());
		this.dataDirResetButton = RESET;
		ACTIONS.append(BROWSE, RESET);
		DATA_DIR_ROW.append(LABEL, this.dataDirInput, ACTIONS);
		section.appendChild(DATA_DIR_ROW);

		// この欄の補足
		const NOTE       = document.createElement('p');
		NOTE.className   = 'tms-mde-settings-description';
		NOTE.textContent = '変更時は config・snippets・backups を新しい保存先へコピーします。移行元は削除しません。';
		section.appendChild(NOTE);
		this.AddCheckbox(section, 'update.checkOnStartup', '起動時に更新を確認する');
	}

	// ----------------------------------------------
	// 入力欄
	// ----------------------------------------------

	/**
	 * 文字列の入力行を足し、変更でそのキーを保存する
	 * @param section - 行を足す節
	 * @param key - ドット区切りの設定キー
	 * @param label - 入力のラベル
	 * @returns 足した行
	 */
	private AddText(section: HTMLElement, key: string, label: string): HTMLDivElement {
		// 文字の入力欄
		const INPUT = document.createElement('input');
		INPUT.type  = 'text';
		INPUT.value = String(this.GetValue(key));
		// 入力を確定したときだけ、文字列のまま保存する
		INPUT.addEventListener('change', () => void this.SaveValue(key, INPUT.value, INPUT));
		return this.AddControlRow(section, key, label, INPUT);
	}

	/**
	 * 数値の入力行を足し、範囲外の入力は保存しない
	 * @param section - 行を足す節
	 * @param key - ドット区切りの設定キー
	 * @param label - 入力のラベル
	 * @param min - 受け付ける最小値
	 * @param max - 受け付ける最大値
	 * @returns 足した行
	 */
	private AddNumber(section: HTMLElement, key: string, label: string, min: number, max: number): HTMLDivElement {
		// 数の入力欄
		const INPUT = document.createElement('input');
		INPUT.type  = 'number';
		INPUT.min   = String(min);
		INPUT.max   = String(max);
		INPUT.value = String(this.GetValue(key));
		// 入力を確定したときだけ、数値にして保存する
		INPUT.addEventListener('change', () => void this.SaveValue(key, Number(INPUT.value), INPUT));
		return this.AddControlRow(section, key, label, INPUT);
	}

	/**
	 * 色の入力行を足す
	 * 空を許す指定で空にしたときは空文字を保存する
	 * @param section - 行を足す節
	 * @param key - ドット区切りの設定キー
	 * @param label - 入力のラベル
	 * @param options - 空を許すかと、空のとき示す文言、カラーピッカーの代替色。省略時は空を許さない
	 * @returns 足した行
	 */
	private AddColor(section: HTMLElement, key: string, label: string, options?: { allowEmpty?: boolean; emptyPlaceholder?: string; pickerFallback?: string }): HTMLDivElement {
		// 空を許すか
		const ALLOW_EMPTY     = options?.allowEmpty === true;
		// 値が空か色でないときに色見本へ出す色
		const PICKER_FALLBACK = options?.pickerFallback ?? '#888888';
		// 今の値
		const CURRENT         = String(this.GetValue(key) ?? '');
		// 色見本と入力欄の囲み
		const WRAP            = document.createElement('div');
		WRAP.className        = 'tms-mde-settings-color';
		// 色見本
		const PICKER          = document.createElement('input');
		PICKER.type           = 'color';
		PICKER.value          = ToColorInputValue(CURRENT, PICKER_FALLBACK);
		PICKER.setAttribute('aria-label', `${label}の色見本`);
		// 色の値の入力欄
		const INPUT       = document.createElement('input');
		INPUT.type        = 'text';
		INPUT.value       = CURRENT;
		INPUT.spellcheck  = false;
		INPUT.placeholder = options?.emptyPlaceholder ?? '';
		INPUT.setAttribute('aria-label', label);
		// 見本を動かしているあいだ、テキスト欄だけを同じ色へ追従させる。まだ保存しない
		PICKER.addEventListener('input', () => {
			INPUT.value = PICKER.value;
		});
		// 見本を確定したとき、その色を保存する
		PICKER.addEventListener('change', () => void this.SaveValue(key, PICKER.value, INPUT));
		// テキスト欄を確定したとき、空欄の許可と色の形式を見て保存する
		INPUT.addEventListener('change', () => {
			// 前後の空白を除いた値
			const TRIMMED = INPUT.value.trim();
			// hover色だけは空値をテーマ色指定として扱い、その他はCSS色形式を必須にする
			if (ALLOW_EMPTY && TRIMMED.length === 0) {
				void this.SaveValue(key, '', INPUT);
				return;
			}

			// 空でないが、許可する16進色ではない。保存せず入力を戻す
			if (!IsCssHexColor(TRIMMED)) {
				this.SetStatus('色は #RGB / #RRGGBB / #RRGGBBAA で指定してください。', true);
				this.SyncControls();
				return;
			}

			void this.SaveValue(key, TRIMMED, INPUT);
		});
		WRAP.append(PICKER, INPUT);
		return this.AddControlRow(section, key, label, INPUT, WRAP);
	}

	/**
	 * チェックボックスの行を足し、切り替えでそのキーを保存する
	 * @param section - 行を足す節
	 * @param key - ドット区切りの設定キー
	 * @param label - チェックの文言
	 * @returns 足した行
	 */
	private AddCheckbox(section: HTMLElement, key: string, label: string): HTMLDivElement {
		// チェック
		const INPUT   = document.createElement('input');
		INPUT.type    = 'checkbox';
		INPUT.checked = Boolean(this.GetValue(key));
		// チェックの変更で、その真偽値を保存する
		INPUT.addEventListener('change', () => void this.SaveValue(key, INPUT.checked, INPUT));
		return this.AddControlRow(section, key, label, INPUT);
	}

	/**
	 * 選択リストの行を足し、変更でそのキーを保存する
	 * @param section - 行を足す節
	 * @param key - ドット区切りの設定キー
	 * @param label - 選択のラベル
	 * @param options - 値と表示名の組。並びがリストの順
	 * @returns 足した行
	 */
	private AddSelect(section: HTMLElement, key: string, label: string, options: Array<[string, string]>): HTMLDivElement {
		// 選択欄
		const SELECT = document.createElement('select');
		options.forEach(([value, text]) => {
			// 選択肢
			const OPTION       = document.createElement('option');
			OPTION.value       = value;
			OPTION.textContent = text;
			SELECT.appendChild(OPTION);
		});
		SELECT.value = String(this.GetValue(key));
		// 選択を変えたとき、その値を保存する
		SELECT.addEventListener('change', () => void this.SaveValue(key, SELECT.value, SELECT));
		return this.AddControlRow(section, key, label, SELECT);
	}

	/**
	 * ラベル、入力、既定へ戻すボタンを 1 行にし、バインド一覧へ登録する
	 * @param section - 行を足す節
	 * @param key - ドット区切りの設定キー
	 * @param labelText - 行のラベル
	 * @param control - 値を出す入力
	 * @param wrapper - 入力の代わりに行へ置く要素。色入力のように複数あるときだけ渡す
	 * @returns 足した行
	 */
	private AddControlRow(section: HTMLElement, key: string, labelText: string, control: SettingControl, wrapper?: HTMLElement): HTMLDivElement {
		// 設定の行
		const ROW         = document.createElement('div');
		ROW.className     = 'tms-mde-settings-row';
		// 行の見出し
		const LABEL       = document.createElement('span');
		LABEL.className   = 'tms-mde-settings-label';
		LABEL.textContent = labelText;
		// 「リセット」のボタン。この項目を既定値へ戻す
		const RESET       = document.createElement('button');
		RESET.type        = 'button';
		RESET.className   = 'tms-mde-settings-reset';
		RESET.textContent = 'リセット';
		RESET.setAttribute('aria-label', `${labelText}をリセット`);
		// クリックでこの項目だけを既定へ戻す。ボタンの送信は止める
		RESET.addEventListener('click', (event) => {
			event.preventDefault();
			void this.ResetItem(key);
		});
		control.setAttribute('aria-label', labelText);

		ROW.append(LABEL, wrapper ?? control, RESET);
		section.appendChild(ROW);
		this.BINDINGS.push({ key, control });
		return ROW;
	}

	/**
	 * 1 つの設定値を保存し、成功したら入力を保存後の値へ合わせる
	 * 失敗したときは状態行へ理由を出し、入力は保存前の値へ戻す
	 * @param key - ドット区切りの設定キー
	 * @param value - 保存する値
	 * @param control - 成功と失敗のどちらでも表示を合わせる入力
	 */
	private async SaveValue(key: string, value: unknown, control: SettingControl): Promise<void> {
		// 同じ入力から保存を重ねないよう一時無効化し、応答の設定値で関連コントロールも同期する
		control.disabled = true;
		this.SetStatus('保存中...');
		try {
			// 保存後に正規化された設定。失敗したときはここに来ない
			const NEXT    = await this.UpdateSettings(CreateNestedPatch(key, value));
			this.settings = NEXT;
			this.SyncControls();
			this.UpdateExternalBrowserCommandVisibility();
			this.SetStatus('設定を保存しました。');
		} catch (error) {
			this.SyncControls();
			this.SetStatus(this.FormatError(error), true);
		} finally {
			control.disabled = false;
			// 保存中にダイアログが閉じられた入力は、文書に残っていないのでフォーカスしない
			if (document.contains(control)) {
				control.focus();
			}
		}
	}

	/**
	 * ショートカットを正規化して保存する
	 * 空、競合、Windows が届かない既知の組み合わせは保存しない
	 * @param definition - 保存する操作
	 * @param shortcut - 入力されたショートカット。空なら保存しない
	 * @param input - 失敗したときに元の値へ戻す入力
	 */
	private async SaveKeybinding(definition: KeybindingDefinition, shortcut: string, input: HTMLInputElement): Promise<void> {
		// 競合は利用者が意図して重複させる場合もあるため、禁止ではなく確認警告として扱う
		// 他の割り当てと重なるキー。空なら競合は無い
		const CONFLICTS          = FindShortcutConflicts(this.settings.keybindings as unknown as Record<string, string>, definition.key, shortcut);
		// 変更できない操作と重なるキー。空なら固定側の競合は無い
		const FIXED_CONFLICTS    = FindShortcutConflicts(FIXED_SHORTCUTS, '', shortcut);
		// 確認ダイアログに出す警告。無ければ確認せず保存する
		const WARNINGS: string[] = [];
		// 変更できる操作と重なっているときだけ、相手の表示名を警告に足す
		if (CONFLICTS.length > 0) {
			// 定義が無いキーは、表示名の代わりにキー文字列を出す
			const LABELS = CONFLICTS.map((key) => KEYBINDING_DEFINITIONS.find((item) => item.key === key)?.label ?? key);
			WARNINGS.push(`「${LABELS.join('、')}」と競合します。`);
		}
		// 固定操作と重なっている
		if (FIXED_CONFLICTS.length > 0) {
			WARNINGS.push(`固定操作「${FIXED_CONFLICTS.join('、')}」と競合します。`);
		}
		// Windows がアプリへ渡さない既知の組み合わせ
		if (IsKnownWindowsReservedShortcut(shortcut)) {
			WARNINGS.push('Ctrl+Shift+0 はWindowsで予約され、アプリへ届かない環境があります。');
		}
		// 警告があり、かつ利用者が保存を拒んだ。片方だけではキャンセルしない
		if (WARNINGS.length > 0 && !window.confirm(`${WARNINGS.join('\n')}\n\nこの割り当てを保存しますか？`)) {
			this.SetStatus('キーバインドの変更をキャンセルしました。');
			return;
		}

		await this.SaveValue(`keybindings.${definition.key}`, shortcut, input);
	}

	/**
	 * 設定の部分更新を C# へ送り、成功したら保持値と画面へ反映する
	 * @param patch - 変更するキーだけを持つオブジェクト。ドット区切りはネストへ展開する
	 * @returns 保存後の画面設定
	 * @throws {Error} 保存に失敗したとき、C# のメッセージで reject する
	 */
	private async UpdateSettings(patch: Record<string, unknown>): Promise<AppSettings> {
		// C# が正規化した保存結果。失敗時は config が無い
		const RESULT = await InvokeBridge<SaveConfigResponse>(BRIDGE_METHOD.configUpdate, { settings: patch });
		// 失敗、または設定本体が無い。どちらかなら画面へ反映しない
		if (!RESULT.success || !RESULT.config) {
			throw new Error(RESULT.message ?? '設定を保存できませんでした。');
		}
		// ネイティブ側で既定値補完・正規化された設定を、モーダル外の実行状態にも反映する
		this.OPTIONS.OnSettingsApplied(RESULT.config.settings);
		return RESULT.config.settings;
	}

	/**
	 * 1 つの設定キーを既定値へ戻し、入力と画面へ反映する
	 * @param key - 戻す設定キー。ドット区切りもそのまま渡す
	 */
	private async ResetItem(key: string): Promise<void> {
		this.SetStatus('リセット中...');
		try {
			// 1 項目を既定へ戻したあとの設定。失敗時は config が無い
			const RESULT = await InvokeBridge<SaveConfigResponse>(BRIDGE_METHOD.configResetItem, { itemKey: key });
			// 失敗、または設定本体が無い。どちらかなら画面は変えない
			if (!RESULT.success || !RESULT.config) {
				throw new Error(RESULT.message ?? '設定をリセットできませんでした。');
			}
			this.settings = RESULT.config.settings;
			this.OPTIONS.OnSettingsApplied(this.settings);
			this.SyncControls();
			this.RenderContextMenuList('editor');
			this.RenderContextMenuList('tab');
			this.UpdateExternalBrowserCommandVisibility();
			// 有効一覧だけ戻しても、適用済みの CSS は残るので読み直す
			if (key === 'cssSnippets.enabled') {
				// 有効一覧のリセットはCSS本体の再適用まで行わないと画面に古いスタイルが残る
				await this.ReloadSnippets();
			}
			this.SetStatus('設定を既定値へ戻しました。');
		} catch (error) {
			this.SetStatus(this.FormatError(error), true);
		}
	}

	/**
	 * すべての設定を既定へ戻し、ダイアログを描き直す
	 */
	private async ResetAll(): Promise<void> {
		// 全項目を戻す前の確認。拒まれたら何も送らない
		if (!window.confirm('dataDirを除くすべての設定を既定値へ戻します。よろしいですか？')) {
			return;
		}
		this.SetStatus('すべての設定をリセット中...');
		try {
			// 全項目を既定へ戻したあとの設定。失敗時は config が無い
			const RESULT = await InvokeBridge<SaveConfigResponse>(BRIDGE_METHOD.configResetAll);
			// 失敗、または設定本体が無い。どちらかなら画面は変えない
			if (!RESULT.success || !RESULT.config) {
				throw new Error(RESULT.message ?? '設定をリセットできませんでした。');
			}
			this.settings = RESULT.config.settings;
			this.OPTIONS.OnSettingsApplied(this.settings);
			this.SyncControls();
			this.RenderContextMenuList('editor');
			this.RenderContextMenuList('tab');
			this.UpdateExternalBrowserCommandVisibility();
			await this.ReloadSnippets();
			this.SetStatus('すべての設定を既定値へ戻しました。');
		} catch (error) {
			this.SetStatus(this.FormatError(error), true);
		}
	}

	/**
	 * CSS スニペットを読み直し、一覧と状態行を更新する
	 */
	private async ReloadSnippets(): Promise<void> {
		this.SetStatus('CSSスニペットを再読み込み中...');
		try {
			this.cssSnippets = await InvokeBridge<CssSnippetsResponse>(BRIDGE_METHOD.cssSnippetsList);
			this.OPTIONS.OnCssSnippetsApplied(this.cssSnippets);
			this.UpdateSnippetDirectoryInfo();
			this.RenderSnippetList();
			// 読み込み結果の文言と、失敗として出すか。一覧が空でもエラーとは限らない
			const STATUS = GetCssSnippetsReloadStatus(this.cssSnippets);
			this.SetStatus(STATUS.message, STATUS.isError);
		} catch (error) {
			this.SetStatus(this.FormatError(error), true);
		}
	}

	/**
	 * スニペットの有効チェックを、最新の一覧から描き直す
	 */
	private RenderSnippetList(): void {
		// 一覧の置き場所がまだ無い。描く前にセクションが閉じられたとき
		if (!this.snippetsList) {
			return;
		}
		this.snippetsList.innerHTML = '';
		// フォルダに CSS が無い。チェックは出さず説明だけ出す
		if (this.cssSnippets.snippets.length === 0) {
			// 空であることを示す段落
			const EMPTY       = document.createElement('p');
			EMPTY.className   = 'tms-mde-settings-description';
			EMPTY.textContent = '.css ファイルがありません。';
			this.snippetsList.appendChild(EMPTY);
			return;
		}

		this.cssSnippets.snippets.forEach((snippet) => {
			// 1 ファイル分の行。チェックと名前を並べる
			const LABEL       = document.createElement('label');
			LABEL.className   = 'tms-mde-settings-snippet';
			// そのファイルを有効にするチェック。読み込みエラーのあいだは操作できない
			const CHECKBOX    = document.createElement('input');
			CHECKBOX.type     = 'checkbox';
			CHECKBOX.checked  = snippet.enabled;
			CHECKBOX.disabled = Boolean(snippet.error);
			// チェックの変更で、そのスニペットの有効だけを保存する。読み込みエラーの項目は無効のまま
			CHECKBOX.addEventListener('change', () => void this.ToggleSnippet(snippet.name, CHECKBOX.checked, CHECKBOX));
			// ファイル名。パスは出さない
			const NAME       = document.createElement('span');
			NAME.textContent = snippet.name;
			LABEL.append(CHECKBOX, NAME);
			// そのファイルを読めなかった。理由を行の末尾に出す
			if (snippet.error) {
				// 読み込み失敗の理由
				const ERROR       = document.createElement('span');
				ERROR.className   = 'tms-mde-settings-inline-error';
				ERROR.textContent = snippet.error;
				LABEL.appendChild(ERROR);
			}
			this.snippetsList?.appendChild(LABEL);
		});
	}

	/**
	 * スニペットフォルダのパスと、フォルダ自体のエラー表示を更新する
	 */
	private UpdateSnippetDirectoryInfo(): void {
		// パス表示が描かれているときだけ文言を替える。セクション未描画なら何もしない
		if (this.snippetDirectoryPath) {
			this.snippetDirectoryPath.textContent = `現在参照しているフォルダ: ${this.cssSnippets.directoryPath}`;
		}

		// フォルダ自体のエラー欄があるときだけ、文言と表示を合わせる
		if (this.snippetError) {
			this.snippetError.textContent = this.cssSnippets.error ?? '';
			this.snippetError.hidden      = !this.cssSnippets.error;
		}
	}

	/**
	 * スニペットの有効状態を保存し、画面のスタイルへ反映する
	 * 失敗したときはチェックを元へ戻す
	 * @param name - 切り替えるファイル名
	 * @param enabled - 有効にするなら true
	 * @param checkbox - 失敗したときに戻すチェックボックス
	 */
	private async ToggleSnippet(name: string, enabled: boolean, checkbox: HTMLInputElement): Promise<void> {
		// Setで重複を避けながら対象名だけを増減し、保存後の一覧は実ファイル状態から再取得する
		// 保存する有効ファイル名。同じ名前は 1 つにまとめる
		const CURRENT = new Set(this.settings.cssSnippets.enabled);
		// オンにしたファイルを一覧へ足す
		if (enabled) {
			CURRENT.add(name);
		} else {
			CURRENT.delete(name);
		}

		checkbox.disabled = true;
		try {
			this.settings = await this.UpdateSettings({
				cssSnippets: { enabled: [...CURRENT] }
			});
			await this.ReloadSnippets();
		} catch (error) {
			// 保存失敗時はチェックだけ先に反転していたため、直前の状態へ戻す
			checkbox.checked = !enabled;
			this.SetStatus(this.FormatError(error), true);
		} finally {
			checkbox.disabled = false;
		}
	}

	/**
	 * スニペットフォルダを OS のエクスプローラーで開く
	 */
	private async OpenSnippetsFolder(): Promise<void> {
		try {
			await InvokeBridge(BRIDGE_METHOD.cssSnippetsOpenFolder);
			this.SetStatus('CSSスニペットフォルダを開きました。');
		} catch (error) {
			this.SetStatus(this.FormatError(error), true);
		}
	}

	/**
	 * 新しいデータディレクトリを選び、設定の場所を移す
	 * キャンセルと失敗では、いまの場所のままにする
	 */
	private async ChangeDataDir(): Promise<void> {
		// ポータブル版は保存先を動かせない
		if (this.IS_PORTABLE) {
			this.SetStatus('ポータブル版ではデータ保存先を変更できません。', true);
			return;
		}
		// 設定だけでなく複数ディレクトリをコピーするため、長時間処理の開始前に明示確認する
		if (!window.confirm('データ保存先を変更し、config・snippets・backupsを移行します。移行元は削除されません。続行しますか？')) {
			return;
		}
		this.SetStatus('データを移行中です。アプリを終了しないでください...');
		try {
			// フォルダ選択と移行の結果。キャンセルも失敗として返る
			const RESULT = await InvokeBridge<MigrateDataDirResponse>(BRIDGE_METHOD.configChangeDataDir);
			// 移行できていない。キャンセルと失敗で出し分ける
			if (!RESULT.success) {
				// 利用者がフォルダ選択を閉じた。保存先は変えない
				if (RESULT.message === 'キャンセルされました。') {
					this.SetStatus('dataDirの変更をキャンセルしました。');
					return;
				}
				throw new Error(RESULT.message ?? 'dataDirを変更できませんでした。');
			}
			await this.RefreshAfterDataDirChange();
			this.SetStatus('dataDirを変更しました。移行元のデータは保持されています。');
		} catch (error) {
			this.SetStatus(this.FormatError(error), true);
		}
	}

	/**
	 * データディレクトリを既定の場所へ戻す
	 */
	private async ResetDataDir(): Promise<void> {
		// ポータブル版は既定の場所へも戻せない
		if (this.IS_PORTABLE) {
			this.SetStatus('ポータブル版ではデータ保存先を変更できません。', true);
			return;
		}
		// 移行の確認。拒まれたら送らない
		if (!window.confirm('dataDirを既定の保存先へ戻し、データを移行します。移行元は削除されません。続行しますか？')) {
			return;
		}
		this.SetStatus('既定のdataDirへ移行中です...');
		try {
			// 既定の保存先へ戻した応答。設定本体が無くても成功なら再読込へ進む
			const RESULT = await InvokeBridge<SaveConfigResponse>(BRIDGE_METHOD.configResetItem, { itemKey: 'dataDir' });
			// 戻せなかった。画面の保存先は変えない
			if (!RESULT.success) {
				throw new Error(RESULT.message ?? 'dataDirを既定値へ戻せませんでした。');
			}
			await this.RefreshAfterDataDirChange();
			this.SetStatus('dataDirを既定の保存先へ戻しました。');
		} catch (error) {
			this.SetStatus(this.FormatError(error), true);
		}
	}

	/**
	 * データディレクトリを移したあと、設定とスニペットを読み直して描き直す
	 */
	private async RefreshAfterDataDirChange(): Promise<void> {
		// 保存ルートが変わると設定とスニペットの参照先も変わるため、関連キャッシュを一括で再取得する
		// 移したあとの設定、装飾、保存先情報
		const CONFIG           = await InvokeBridge<ConfigGetResponse>(BRIDGE_METHOD.configGet);
		this.settings          = CONFIG.config.settings;
		this.customDecorations = CONFIG.config.customDecorations.map((rule) => ({ ...rule }));
		this.dataDirInfo       = CONFIG.dataDirInfo;
		this.cssSnippets       = await InvokeBridge<CssSnippetsResponse>(BRIDGE_METHOD.cssSnippetsList);
		this.OPTIONS.OnSettingsApplied(this.settings);
		this.OPTIONS.OnCustomDecorationsApplied(this.customDecorations);
		this.OPTIONS.OnCssSnippetsApplied(this.cssSnippets);
		this.SyncControls();
		// 保存先の入力が描かれているときだけ、移したあとのパスを入れる
		if (this.dataDirInput) {
			this.dataDirInput.value = this.dataDirInfo.dataDir;
		}
		// 既定へ戻すボタンがあるときだけ、既定と同じなら押せなくする
		if (this.dataDirResetButton) {
			this.dataDirResetButton.disabled = this.dataDirInfo.dataDir.toLowerCase() === this.dataDirInfo.defaultDataDir.toLowerCase();
		}
		this.RenderSnippetList();
		this.RenderCustomDecorationList();
		this.RenderContextMenuList('editor');
		this.RenderContextMenuList('tab');
		this.UpdateSnippetDirectoryInfo();
		this.UpdateExternalBrowserCommandVisibility();
	}

	/**
	 * 保持している設定値を、いま画面にある入力へ書き戻す
	 */
	private SyncControls(): void {
		// 保存・リセット後の正規化値を全入力へ戻し、個別UIに古い値が残らないようにする
		this.BINDINGS.forEach(({ key, control }) => {
			// そのキーの保存値。階層が無いときは undefined
			const VALUE = this.GetValue(key);
			// チェックボックスだけ真偽で戻す。それ以外は文字列。種類が違う入力へは入れない
			if (control instanceof HTMLInputElement && control.type === 'checkbox') {
				control.checked = Boolean(VALUE);
			} else {
				control.value = String(VALUE ?? '');
			}

			// 同じ行の色選択。色以外の行には無い
			const PICKER = control.parentElement?.querySelector<HTMLInputElement>('input[type="color"]');
			// 色選択がある行だけ、空や不正な値をピッカーが受け取れる色へ替える
			if (PICKER) {
				// 空のときのピッカー色。ホバー枠だけ青、ほかは灰
				const FALLBACK = key === 'imageBorder.hoverColor' ? '#2563eb' : '#888888';
				PICKER.value   = ToColorInputValue(String(VALUE ?? ''), FALLBACK);
			}
		});
		// 採番ルールの見本も、保存後の値へ合わせる
		this.LIST_NUMBERING_SAMPLE_UPDATERS.forEach((update) => update());
		// 日付と時刻の見本も、保存後の書式へ合わせる
		this.DATE_TIME_SAMPLE_UPDATERS.forEach((update) => update());
	}

	/**
	 * 外部ブラウザがカスタムのときだけ、コマンド入力を表示する
	 */
	private UpdateExternalBrowserCommandVisibility(): void {
		// コマンド入力がまだ無い。外部ブラウザのセクションを描く前
		if (!this.externalBrowserCommandInput) {
			return;
		}

		this.externalBrowserCommandInput.disabled = this.GetValue('externalBrowser.mode') !== 'custom';
	}

	/**
	 * ドット区切りのキーで、保持している設定値を取る
	 * 途中の階層が無いときは undefined
	 * @param key - ドット区切りの設定キー
	 * @returns そのキーの値。階層が無いときは undefined
	 */
	private GetValue(key: string): unknown {
		// ドット区切りキーを共通化し、各設定画面がネスト構造を個別にたどらずに済むようにする
		return key.split('.').reduce<unknown>((current, part) => {
			// 途中の階層が無い、またはオブジェクトではない。どちらかならそれ以上たどらない
			if (!current || typeof current !== 'object') {
				return undefined;
			}
			return (current as Record<string, unknown>)[part];
		}, this.settings);
	}

	/**
	 * ダイアログ下部の状態行を書き換える
	 * @param message - 出す文言
	 * @param error - 失敗として目立たせるか。省略時は false
	 */
	private SetStatus(message: string, error = false): void {
		this.STATUS.textContent = message;
		this.STATUS.classList.toggle('is-error', error);
	}

	/**
	 * 失敗を状態行へ出せる文字列にする
	 * @param error - catch した値
	 * @returns Error ならその message、それ以外は文字列化した値
	 */
	private FormatError(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}

	/**
	 * 背面ごとダイアログを文書から外し、背面の操作を戻して呼び出し元へ知らせる
	 * 未保存の入力は捨てる。保存済みの値は呼び出し元に残っている
	 */
	private Close(): void {
		this.BACKDROP.remove();
		this.RestoreBackgroundInert();
		this.OPTIONS.OnClosed();
	}
}

/**
 * ドット区切りの設定キーを、部分更新用のネストしたオブジェクトへ展開する
 * 途中の階層は空オブジェクトで作り、最後の部品へ値を入れる
 * @param key - ドット区切りの設定キー
 * @param value - そのキーへ保存する値
 * @returns 変更点だけを持つオブジェクト
 */
function CreateNestedPatch(key: string, value: unknown): Record<string, unknown> {
	// config:updateが部分更新できるよう、ドット区切りキーを最小のネストオブジェクトへ展開する
	// 部分更新の根。途中の階層だけを持つ
	const ROOT: Record<string, unknown> = {};
	// いま値を足している階層。最初は根
	let current                         = ROOT;
	// ドットで分けたキー。最後の部品だけが値を持つ
	const PARTS                         = key.split('.');

	PARTS.forEach((part, index) => {
		// 最後の部品。ここに保存値を置き、それより下は作らない
		if (index === PARTS.length - 1) {
			current[part] = value;
			return;
		}
		// 次の階層。空のオブジェクトで作る
		const CHILD: Record<string, unknown> = {};
		current[part]                        = CHILD;
		current                              = CHILD;
	});

	return ROOT;
}
