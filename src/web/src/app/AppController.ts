/**
 * ウィンドウ内のタブ、分割、設定、保存をまとめて動かす
 * ファイルの実読み書きは C# ブリッジへ渡し、このクラスは画面とエディタ状態を持つ
 * @file
 */
import { redo, redoDepth, selectAll, undo, undoDepth } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { BRIDGE_EVENT, BRIDGE_METHOD, InvokeBridge, OnBridgeEvent, PostDroppedFiles, WriteLog } from '../bridge';
import { CreateEditorState, MountEditorView, ReconfigureEditorState, ReplaceEditorText } from '../editor/createEditor';
import { BuildToggleTaskMarkerTransaction } from '../editor/checkboxToggle';
import { SET_LINE_EOLS_EFFECT } from '../editor/eolMarkers';
import { CompileCustomDecorationRules, type CompiledCustomDecorationRule } from '../livePreview/customDecorations';
import { FindMarkdownLinkUrlFromMouseEvent, IsSupportedExternalLinkUrl, SET_DOCUMENT_CONTEXT_EFFECT, SET_VIEW_MODE_EFFECT } from '../livePreview/livePreviewPlugin';
import { ApplyTableAlignSnapshot, ApplyTableColumnAlignSnapshot, ApplyTableMergeSnapshot, ApplyTableStructureSnapshot, ClearActiveTableMenuTarget, SnapshotActiveTableMenu, SnapshotTableMergeActionFromEvent, SnapshotTableStructureActionFromEvent, TABLE_MENU_STATE_CHANGE_EVENT, type TableColumnAlignTarget, type TableMergeMenuSnapshot, type TableStructureMenuSnapshot } from '../livePreview/tableWidget';
import type { CellAlign, TableAlignPatch } from '../livePreview/tableMerge';
import { BuildTableInsertionChange, CreateMarkdownTable, type TableStructureAction } from '../livePreview/tableStructure';
import { ShowActionToast, ShowToast, type ToastHandle } from './toast';
import type { AppReadyPayload, AppSettings, ConfigGetResponse, CssSnippetsResponse, CustomDecorationRule, DataDirInfo, DetachedTabDropPayload, DetachedTabPayload, EncodingKind, EolKind, PasteForEditorResult, SaveConfigResponse, TabModel, TextFileInfo, UpdateCheckResponse, UpdateDownloadProgress, UpdateReleaseInfo, ViewMode } from '../types/app';
import { DismissContextMenus, ShowCloseConfirmDialog, ShowContextMenuAtPoint, ShowEncodingMenu, ShowEolConvertMenu, ShowEolMixedDialog, ShowErrorMessage, ShowInsertTableDialog, ShowReloadEncodingDialog, ShowSaveAsOptionsDialog, type ContextMenuEntry } from './dialogs';
import { ApplyCodeFontFamily, DEFAULT_CODE_FONT_FAMILY } from './codeFont';
import { ApplyImageBorder, DEFAULT_IMAGE_BORDER } from './imageBorder';
import { ResolveListNumbering } from '../livePreview/orderedListLabels';
import { ApplyTheme } from './theme';
import { BindUiZoom, ComputeZoomedFontSize, FormatUiZoomPercent, GetUiZoom, HandleUiZoomKeydown, ResetUiZoom } from './uiZoom';
import { BuildTabTitle, BuildWindowTitle, FormatEncodingLabel, FormatEolLabel, IsLargeFile, NormalizeEol } from '../utils/format';
import { CreateUniformLineEols, ReconstructWithLineEols, SplitPreservingEol, SyncLineEols, ToCm6Text } from '../utils/lineEol';
import { IsFileDrag } from '../utils/dragDrop';
import { MatchesShortcut } from '../utils/keybindings';
import { FormatDateTime } from '../utils/dateTimeFormat';
import { ShouldSkipEditorPasteCapture } from '../editor/pasteCapture';
import { CloseOpenSearchPanel, MoveToSearchMatch, OpenFindPanel, OpenReplacePanel } from '../search/searchPanel';
import { CalculateSplitRatio, CreateSynchronizedTransaction, type SplitDirection } from '../split/splitView';
import { CreatePaneLayout, FindAdjacentPaneId, ListPaneIds, RemovePane, SplitPane, UpdateSplitRatio, type PaneId, type PaneLayoutNode, type PaneSplit } from '../split/paneLayout';
import { ApplyTabBarWheelScroll, RevealElementInHorizontalScroller } from '../split/tabBarScroll';
import { IsPointInHorizontalScrollbar, ShouldOpenUntitledTabOnTabBarDoubleClick } from '../split/tabBarEmptyClick';
import { CalculatePaneDropPlacement, type PaneDropPlacement } from '../split/tabDrop';
import { CreateDraggableTabElement } from '../split/tabElement';
import { CalculateTabDropIndex, ShouldCloseWindowAfterTabRemoval } from '../split/tabTransfer';
import { PickTabAfterRemoval, RecordTabFocus } from '../split/tabFocusHistory';
import { SettingsModal } from '../settings/SettingsModal';
import { ApplyCssSnippets, GetCssSnippetsReloadStatus } from '../settings/cssSnippets';
import { CONTEXT_MENU_ITEM_LABELS, CreateDefaultContextMenuSettings, IsContextMenuSeparator, NormalizeContextMenuSettings } from '../settings/contextMenuSettings';
import { CreateSessionSnapshot, IsEmptySessionSnapshot, NormalizeSessionSnapshot, PrunePaneLayout, SESSION_SCHEMA_VERSION, type SessionSnapshot } from '../session/sessionState';
import { CreateCaretRedrawSpec } from '../editor/caretRedraw';
import { CaptureNoteViewPosition, NormalizeNoteViewPositionDocument, NoteViewPositionMemory, RestoreNoteViewScroll, SelectionFromNoteViewPosition, type NoteViewPosition } from '../editor/noteViewPosition';
import { CollapseAllHeadings, ExpandAllHeadings, ExpandHeadingAt, GetCollapsedHeadingFroms, GetCollapsedHeadingKeys, HasCollapsedHeadings, HasFoldableHeadings, RestoreCollapsedHeadingKeys } from '../editor/headingFold';
import { BuildOutlineTree, CollectOutlineAncestorFroms, CollectFoldableOutlineFroms, CollectOutlineItems, ComputeOutlineListScrollTop, FindActiveOutlineItemIndex, JumpToOutlineItem, PreserveEditorFocusOnOutlineMouseDown, type OutlineItem, type OutlineTreeNode } from '../outline/outline';
import { CalculateOutlineWidth, ClampOutlineWidth, DEFAULT_OUTLINE_WIDTH, OUTLINE_KEYBOARD_RESIZE_STEP } from '../outline/outlineResize';
import { RenderExportHtml, type ExportImageRequest } from '../export/renderExportHtml';
import { RememberExportMedia, type ExportMediaFile } from '../export/exportMedia';
import { BuildTableMenuEnabledState, IsTableMenuAction, type TableMenuAction } from './tableMenu';

/**
 * 画面が保持する 1 タブ
 * 保存比較用の `TabModel` に、まだマウントしていないエディタ状態を足す
 */
type TabRuntime = TabModel & {
	/** このタブの CodeMirror 状態。表示中でなくても本文と選択を持つ */
	editorState: EditorState;
};

/**
 * 1 つの分割ペインが持つタブと表示
 * レイアウト木とは別に、ペイン ID から引く
 */
type PaneRuntime = {
	/** レイアウト上のペイン ID */
	paneId: PaneId;
	/** このペインのタブ ID。左から表示する順 */
	tabIds: string[];
	/** 選択中のタブ。タブが無いときは null */
	activeTabId: string | null;
	/** タブ ID から、非表示中も含むエディタ状態 */
	editorStates: Map<string, EditorState>;
	/** タブ ID から表示モード */
	viewModes: Map<string, ViewMode>;
	/** 選んだ順のタブ ID。末尾が直近。選択中のタブを閉じたときの戻り先を決める。並びから外したタブは除く */
	recentTabIds: string[];
};

/**
 * C# へ保存を頼んだ結果
 * 失敗時もパスと文字コードは、試みた値を返す
 */
type SaveFileResult = {
	/** ディスクへ書けたか */
	success: boolean;
	/** 書いた、または書こうとしたパス */
	filePath: string;
	/** 保存に使った文字コード */
	encoding: EncodingKind;
	/** 保存後の主要な改行 */
	primaryEol: EolKind;
	/** 保存後も改行が混在しているか */
	eolMixed: boolean;
};

/**
 * 設定を読む前に使う初期値
 * 起動後は `mergeSettingsWithDefaults` で欠落を補い、このオブジェクト自体は変えない
 */
const DEFAULT_SETTINGS: AppSettings = {
	theme: 'system',
	editorFontFamily: '"Consolas", "BIZ UDゴシック", monospace',
	codeFontFamily: DEFAULT_CODE_FONT_FAMILY,
	editorFontSize: 15,
	showLineNumbers: true,
	showEolMarkers: true,
	wordWrap: true,
	defaultViewMode: 'live-preview',
	tabSize: 4,
	largeFileThresholdMb: 2,
	loadRemoteImages: true,
	attachmentFolder: '',
	imageBorder: { ...DEFAULT_IMAGE_BORDER },
	listNumbering: ResolveListNumbering(null),
	insertDateFormat: 'YYYY年MM月DD日（EEEE）',
	insertTimeFormat: 'HH時mm分',
	newFileEncoding: 'utf8',
	newFileEol: 'crlf',
	restoreSessionOnStartup: false,
	closeAppWhenLastTabClosed: false,
	externalChangeBehavior: 'auto-reload',
	instanceMode: 'single-instance',
	outline: {
		visible: true,
		side: 'right',
		width: DEFAULT_OUTLINE_WIDTH
	},
	export: {
		style: 'live-preview',
		outline: {
			enabled: true,
			side: 'right'
		}
	},
	externalBrowser: {
		mode: 'default',
		customCommand: ''
	},
	update: {
		checkOnStartup: true,
		skippedVersion: '',
		lastCheckedAt: ''
	},
	cssSnippets: {
		enabled: []
	},
	keybindings: {
		newFile: 'Ctrl+N',
		openFile: 'Ctrl+O',
		save: 'Ctrl+S',
		saveAs: 'Ctrl+Shift+S',
		closeTab: 'Ctrl+W',
		nextTab: 'Ctrl+Tab',
		prevTab: 'Ctrl+Shift+Tab',
		find: 'Ctrl+F',
		replace: 'Ctrl+R',
		findNext: 'F3',
		findPrev: 'Shift+F3',
		toggleViewMode: 'Ctrl+E',
		toggleOutline: 'Ctrl+Shift+O',
		splitHorizontal: 'Ctrl+Shift+-',
		splitVertical: 'Ctrl+Shift+\\',
		unsplit: 'Ctrl+Shift+U',
		toggleCheckbox: 'Ctrl+Enter',
		exportHtml: 'Ctrl+Shift+H',
		exportPdf: 'Ctrl+Shift+P',
		print: 'Ctrl+P',
		pastePlain: 'Ctrl+Shift+V',
		insertDate: 'Ctrl+;',
		insertTime: 'Ctrl+:'
	},
	search: {
		restoreCalloutFoldStateOnMove: false
	},
	contextMenu: CreateDefaultContextMenuSettings()
};

/**
 * ウィンドウ 1 つの編集セッション
 * DOM の取得、ブリッジ購読、タブとペインの状態をコンストラクタで始め、破棄はアプリ終了に任せる
 */
export class AppController {
	/** 最初からあるペインの ID。分割をすべて畳んだときもこの ID に戻す */
	private static readonly INITIAL_PANE_ID = 'pane-initial';

	/** 表示位置の保存をまとめる待ち時間。単位はミリ秒。入力のたびにディスクへ書かない */
	private static readonly NOTE_VIEW_POSITION_SAVE_DELAY_MS = 400;

	/** 適用中の画面設定。起動時は既定値で、準備完了後に読み込んだ設定へ置き換わる */
	private settings: AppSettings = DEFAULT_SETTINGS;

	/** エディタへ渡す、コンパイル済みのカスタム装飾。無効なルールは含めない */
	private customDecorationRules: CompiledCustomDecorationRule[] = [];

	/** 設定画面へ返す、保存形式のカスタム装飾。無効なルールも含む */
	private rawCustomDecorations: CustomDecorationRule[] = [];

	/** データディレクトリの場所。未取得のあいだは空文字 */
	private dataDirInfo: DataDirInfo = {
		dataDir: '',
		defaultDataDir: ''
	};

	/** ポータブル起動か。準備完了の通知で更新する */
	private isPortable = false;

	/** 最後に読んだ CSS スニペット。未取得のあいだは空 */
	private cssSnippets: CssSnippetsResponse = {
		directoryPath: '',
		snippets: []
	};

	/** このウィンドウのタブ。ペインをまたいで 1 つの配列に置く */
	private tabs: TabRuntime[] = [];

	/** アクティブペインで選択中のタブ。タブが無いときは null */
	private activeTabId: string | null = null;

	/** アクティブペインのエディタ。ペインが無い描画前は null */
	private editorView: EditorView | null = null;

	/** 次の貼り付けを書式なしにするか。プレーン貼り付けの直前だけ true */
	private suppressSmartPaste = false;

	/** 更新ダウンロード中の通知。表示していなければ null */
	private updateDownloadToast: ToastHandle | null = null;

	/** ペイン ID から、いま DOM に載っているエディタ */
	private readonly EDITOR_VIEWS = new Map<PaneId, EditorView>();

	/** フォーカスしているペイン。初期値は分割前の単一ペイン */
	private activePaneId: PaneId = AppController.INITIAL_PANE_ID;

	/** 分割の木。初期値は単一ペイン */
	private paneLayout: PaneLayoutNode = CreatePaneLayout(AppController.INITIAL_PANE_ID);

	/** ペイン ID から、そのペインのタブ一覧。初期ペインは空で入れておく */
	private readonly PANES = new Map<PaneId, PaneRuntime>([
		[
			AppController.INITIAL_PANE_ID,
			{
				paneId: AppController.INITIAL_PANE_ID,
				tabIds: [],
				activeTabId: null,
				editorStates: new Map(),
				viewModes: new Map(),
				// 選択履歴。最初のタブを選んだときから積む
				recentTabIds: []
			}
		]
	]);

	/** 分割先へ本文を写している最中か。true のあいだ再帰的な同期はしない */
	private synchronizingSplitTransaction = false;

	/** ドラッグ中のタブ ID。ドラッグ外は null */
	private tabDragSourceId: string | null = null;

	/** ドラッグを始めたペイン。ドラッグ外は null */
	private tabDragSourcePaneId: PaneId | null = null;

	/** このウィンドウがセッションを保存する側か。準備完了まで false */
	private isSessionOwner = false;

	/** 保存済みノートの表示位置。キーはファイルパス */
	private readonly NOTE_VIEW_POSITIONS = new NoteViewPositionMemory();

	/** 未保存タブの表示位置。キーはタブ ID。ファイルが無いあいだだけ使う */
	private readonly UNTITLED_NOTE_VIEW_POSITIONS = new Map<string, NoteViewPosition>();

	/** 表示位置を読んでよいビュー。マウント直後の空計測を避ける */
	private readonly NOTE_VIEW_CAPTURE_READY = new WeakSet<EditorView>();

	/** 表示位置の記録をすでに予約したビュー。二重予約を防ぐ */
	private readonly NOTE_VIEW_REMEMBER_SCHEDULED = new WeakSet<EditorView>();

	/** 表示位置保存の待ちタイマー。未予約は null */
	private noteViewSaveTimer: number | null = null;

	/** 表示位置の保存を直列化する Promise。前の保存が終わってから次を送る */
	private noteViewSaveChain: Promise<void> = Promise.resolve();

	/** 最後に保存した表示位置 JSON。同じ内容の再送を省く */
	private lastNoteViewPositionJson = '';

	/** 最後にネイティブメニューへ伝えた表操作の活性 JSON。同じ内容の再送を省く */
	private lastTableMenuStateJson = '';

	/** エディタペインを置くホスト。コンストラクタで取得し、その後は変えない */
	private readonly EDITOR_HOST_ELEMENT: HTMLElement;

	/** アウトラインとエディタを含む作業領域。幅の計算に使う */
	private readonly WORKSPACE_ELEMENT: HTMLElement;

	/** アウトラインの枠 */
	private readonly OUTLINE_PANEL_ELEMENT: HTMLElement;

	/** アウトライン幅を変える境界 */
	private readonly OUTLINE_RESIZER_ELEMENT: HTMLElement;

	/** 見出し一覧を描く要素 */
	private readonly OUTLINE_LIST_ELEMENT: HTMLElement;

	/** 見出しが無いときに出す案内 */
	private readonly OUTLINE_EMPTY_ELEMENT: HTMLElement;

	/** アウトラインを表示しているか。設定適用前は false */
	private outlineVisible = false;

	/** 幅変更中のポインター ID。ドラッグ外は null */
	private outlineResizePointerId: number | null = null;

	/** ドラッグ開始時のアウトライン幅。単位は CSS ピクセル */
	private outlineResizeStartWidth = DEFAULT_OUTLINE_WIDTH;

	/** 直前に描いた見出し。キャレット移動で現在位置を更新する */
	private outlineItems: OutlineItem[] = [];

	/** 折りたたんでいる見出しの文書位置 */
	private outlineCollapsedFroms = new Set<number>();

	/**
	 * ステータスバーの表示要素
	 * コンストラクタで id から取得し、その後は差し替えない
	 */
	private readonly STATUS_ELEMENTS: {
		/** キャレットの行と列 */
		cursor: HTMLElement;
		/** 文字数 */
		charCount: HTMLElement;
		/** 文字コード。クリックで変更メニューを開く */
		encoding: HTMLElement;
		/** 改行。クリックで変換メニューを開く */
		eol: HTMLElement;
		/** 表示モード。クリックで切り替える */
		viewMode: HTMLElement;
		/** UI ズーム。100% 以外のクリックで戻す */
		zoom: HTMLElement;
		/** 大ファイルであることの表示 */
		largeFile: HTMLElement;
		/** アプリの版 */
		version: HTMLElement;
	};

	// ----------------------------------------------
	// 起動と更新確認
	// ----------------------------------------------

	/**
	 * DOM を取得し、メニュー、ドロップ、ブリッジの購読を始める
	 * ファイルを開くのは準備完了の通知を受けてから
	 */
	public constructor() {
		this.EDITOR_HOST_ELEMENT     = document.getElementById('tmsMdeEditorHost') as HTMLElement;
		this.WORKSPACE_ELEMENT       = document.getElementById('tmsMdeWorkspace') as HTMLElement;
		this.OUTLINE_PANEL_ELEMENT   = document.getElementById('tmsMdeOutlinePanel') as HTMLElement;
		this.OUTLINE_RESIZER_ELEMENT = document.getElementById('tmsMdeOutlineResizer') as HTMLElement;
		this.OUTLINE_LIST_ELEMENT    = document.getElementById('tmsMdeOutlineList') as HTMLElement;
		this.OUTLINE_EMPTY_ELEMENT   = document.getElementById('tmsMdeOutlineEmpty') as HTMLElement;
		// 起動時に一度だけ取るステータスバーの要素。以後は差し替えない
		this.STATUS_ELEMENTS         = {
			// 選択が変わるたびに「行 n, 列 m」を書く
			cursor: document.getElementById('tmsMdeStatusCursor') as HTMLElement,
			// 本文の文字数を書く
			charCount: document.getElementById('tmsMdeStatusCharCount') as HTMLElement,
			// クリックで、保存に使う文字コードのメニューを開く
			encoding: document.getElementById('tmsMdeStatusEncoding') as HTMLElement,
			// クリックで、文書全体の改行を一種類に揃えるメニューを開く
			eol: document.getElementById('tmsMdeStatusEol') as HTMLElement,
			// クリックでライブプレビューとソースを切り替える。大ファイルは切り替えない
			viewMode: document.getElementById('tmsMdeStatusViewMode') as HTMLElement,
			// 100% 以外のクリックで表示倍率を戻す
			zoom: document.getElementById('tmsMdeStatusZoom') as HTMLElement,
			// 大ファイルのときだけ見せる印
			largeFile: document.getElementById('tmsMdeStatusLargeFile') as HTMLElement,
			// 準備完了の通知で版を書く。届くまで空のまま
			version: document.getElementById('tmsMdeStatusVersion') as HTMLElement
		};

		for (const ELEMENT of Object.values(this.STATUS_ELEMENTS)) {
			ELEMENT.tabIndex = -1;
		}

		// 閉じるボタンでアウトラインを隠し、エディタへフォーカスを戻す
		document.getElementById('tmsMdeOutlineClose')?.addEventListener('click', () => {
			this.SetOutlineVisible(false);
			this.editorView?.focus();
		});
		// 展開ボタンを押してもエディタのフォーカスを奪わない
		document.getElementById('tmsMdeOutlineExpandAll')?.addEventListener('mousedown', PreserveEditorFocusOnOutlineMouseDown);
		// 展開ボタンで、折りたたんだ見出しをすべて開く
		document.getElementById('tmsMdeOutlineExpandAll')?.addEventListener('click', () => {
			this.ExpandAllOutline();
		});
		// 折りたたみボタンを押してもエディタのフォーカスを奪わない
		document.getElementById('tmsMdeOutlineCollapseAll')?.addEventListener('mousedown', PreserveEditorFocusOnOutlineMouseDown);
		// 折りたたみボタンで、子を持つ見出しをすべて閉じる
		document.getElementById('tmsMdeOutlineCollapseAll')?.addEventListener('click', () => {
			this.CollapseAllOutline();
		});
		// 境界を左ボタンで押したとき、幅のドラッグを始める。ドラッグ中の再押下は無視する
		this.OUTLINE_RESIZER_ELEMENT.addEventListener('pointerdown', (event) => this.StartOutlineResize(event));
		// ドラッグ中の移動で、アウトライン幅をポインター位置へ合わせる
		this.OUTLINE_RESIZER_ELEMENT.addEventListener('pointermove', (event) => this.ResizeOutline(event));
		// ボタンを離したら幅を確定し、設定へ保存する
		this.OUTLINE_RESIZER_ELEMENT.addEventListener('pointerup', (event) => this.FinishOutlineResize(event, true));
		// ポインターが取り消されたら、ドラッグ開始時の幅へ戻して保存しない
		this.OUTLINE_RESIZER_ELEMENT.addEventListener('pointercancel', (event) => this.FinishOutlineResize(event, false));
		// 左右キーでアウトライン幅を一段ずつ変える。それ以外のキーは無視する
		this.OUTLINE_RESIZER_ELEMENT.addEventListener('keydown', (event) => this.ResizeOutlineWithKeyboard(event));

		// 文字コード表示のクリックで、保存に使う文字コードを選ばせる
		this.STATUS_ELEMENTS.encoding.addEventListener('click', () => {
			this.HandleEncodingMenuClick();
		});

		// 改行表示のクリックで、文書全体の改行を一種類に揃える
		this.STATUS_ELEMENTS.eol.addEventListener('click', () => {
			this.HandleEolMenuClick();
		});

		// 表示モードのクリックで、ライブプレビューとソースを切り替える
		this.STATUS_ELEMENTS.viewMode.addEventListener('click', () => {
			this.ToggleActiveTabViewMode();
		});

		// エディタ面を右クリックしたときだけ、そのペインをアクティブにして編集メニューを開く。面の外はブラウザのメニューのまま
		this.EDITOR_HOST_ELEMENT.addEventListener('contextmenu', (event) => {
			// 右クリック位置の編集面。タブバーや分割境界の上では null
			const SURFACE = (event.target as HTMLElement | null)?.closest<HTMLElement>('.tms-mde-pane-editor-surface');
			// 編集面の外はブラウザのメニューに任せる
			if (!SURFACE) {
				return;
			}

			event.preventDefault();
			// 編集面を含むペイン。構造が壊れていれば null
			const PANE    = SURFACE.closest<HTMLElement>('.tms-mde-editor-pane');
			// ペイン ID。data 属性が無いときは undefined
			const PANE_ID = PANE?.dataset.paneId as PaneId | undefined;
			// ID が取れたときだけそのペインを前面にする。取れないときはメニューだけ開く
			if (PANE_ID) {
				this.ActivatePane(PANE_ID);
			}
			this.ShowEditorContextMenu(event);
		});

		// 表ウィジェットの対象が変わったとき、ネイティブの表メニューの活性を合わせる
		this.EDITOR_HOST_ELEMENT.addEventListener(TABLE_MENU_STATE_CHANGE_EVENT, () => {
			this.SyncNativeTableMenuState();
		});
		// 表の外を押したとき、表メニューの対象を消す。表の中は選択を維持する
		this.EDITOR_HOST_ELEMENT.addEventListener(
			'mousedown',
			(event) => {
				// 押した要素。テキストノードのときは null
				const TARGET = event.target as HTMLElement | null;
				// 表の中を押したときは対象を残す
				if (TARGET?.closest('.cm-md-table-wrap')) return;
				// 押した位置のペイン ID。ペインの外は undefined
				const PANE_ID = TARGET?.closest<HTMLElement>('.tms-mde-editor-pane')?.dataset.paneId as PaneId | undefined;
				// そのペインのエディタ。ペイン外か未マウントのときは null
				const VIEW    = PANE_ID ? this.EDITOR_VIEWS.get(PANE_ID) : null;
				// マウント済みのエディタがあるときだけ、表メニューの対象を外す
				if (VIEW) ClearActiveTableMenuTarget(VIEW);
			},
			true
		);

		// 100% 以外のクリックで表示倍率を既定へ戻す。100% のクリックは何もしない
		this.STATUS_ELEMENTS.zoom.addEventListener('click', () => {
			// 既に 100% なら戻す操作は不要
			if (GetUiZoom() === 1) {
				return;
			}

			ResetUiZoom();
		});

		// 倍率を変えるたびに、ステータス表示とエディタの文字サイズを合わせる
		BindUiZoom((zoom) => {
			this.UpdateUiZoomStatus(zoom);
			this.ApplyEditorZoom();
		});

		// Escape で開いているメニューを閉じ、続けてショートカットを判定する
		window.addEventListener(
			'keydown',
			(event) => {
				// Escape は Web 側のメニューを閉じる。ショートカット判定は続ける
				if (event.key === 'Escape') {
					this.DismissAllMenus();
				}

				void this.HandleGlobalKeydown(event);
			},
			true
		);

		// ファイルのドラッグ中だけ、ドロップを受け付けるカーソルにする。ファイル以外はブラウザに任せる
		// 設定画面などのダイアログを開いているあいだは、禁止のカーソルにしてドロップさせない
		window.addEventListener(
			'dragover',
			(event) => {
				// ファイルでなければ、ブラウザのドラッグのままにする
				if (!IsFileDrag(event.dataTransfer)) {
					return;
				}

				// 既定の動作を残すと、WebView がドロップしたファイルそのものを表示しかねない。止めたうえで効果を決める
				event.preventDefault();
				event.stopPropagation();
				// dataTransfer が無いドラッグでは、効果を書けない
				if (event.dataTransfer) {
					// ダイアログ表示中は none にし、drop を起こさない。それ以外はコピーとして受け付ける
					event.dataTransfer.dropEffect = this.IsModalDialogOpen() ? 'none' : 'copy';
				}
			},
			true
		);

		// ファイルをドロップしたとき、メニューを閉じてそのファイルを開く。ファイル以外はブラウザに任せる
		window.addEventListener(
			'drop',
			(event) => {
				// ファイルでなければ開かない
				if (!IsFileDrag(event.dataTransfer)) {
					return;
				}

				event.preventDefault();
				event.stopPropagation();
				// ダイアログを開いているあいだは開かない。dragover で禁止にしてあるので、通常はここへ来ない
				if (this.IsModalDialogOpen()) {
					return;
				}

				this.DismissAllMenus();

				// ドロップされたファイル一覧。dataTransfer が無いときは undefined
				const FILES = event.dataTransfer?.files;
				// ファイルが 1 件も無いドロップは無視する
				if (!FILES || FILES.length === 0) {
					return;
				}

				// WebView2 では File.path が取れないため、C# 側へ AdditionalObjects として渡す
				PostDroppedFiles(FILES);
			},
			true
		);

		// メニューの外を押したとき、開いているメニューを閉じる。メニュー内は項目選択のため残す
		document.addEventListener(
			'mousedown',
			(event) => {
				// 押した要素。テキストノードのときは null
				const TARGET = event.target as HTMLElement | null;
				// メニュー上の押下は、項目を選ぶ操作なので閉じない
				if (TARGET?.closest('.tms-mde-context-menu')) {
					return;
				}

				this.DismissAllMenus();
			},
			true
		);

		// エディタへフォーカスが移ったら、開いているメニューを閉じる
		this.EDITOR_HOST_ELEMENT.addEventListener('focusin', () => {
			this.DismissAllMenus();
		});

		// シェルの準備完了で、版・設定・セッション・起動ファイルを画面へ載せる
		OnBridgeEvent(BRIDGE_EVENT.appReady, (payload) => {
			void this.HandleAppReady(payload as AppReadyPayload);
		});

		// シェルが渡したパスを順に開く。一覧が空なら何も開かない
		OnBridgeEvent(BRIDGE_EVENT.appOpenFiles, (payload) => {
			// 開くパス。通知に files が無いときは空で、1 件も開かない
			const FILES = (payload as { files?: string[] }).files ?? [];
			void this.OpenFilePaths(FILES);
		});

		// 終了確認を始め、未保存のタブがあれば保存か破棄を尋ねる
		OnBridgeEvent(BRIDGE_EVENT.appQueryClose, () => {
			void this.HandleQueryClose();
		});

		// シェルの都合で、Web 側のコンテキストメニューだけ閉じる
		OnBridgeEvent(BRIDGE_EVENT.uiDismissContextMenus, () => {
			DismissContextMenus();
		});

		// メニューの新規から、空のタブを作る
		OnBridgeEvent(BRIDGE_EVENT.menuNewFile, () => {
			void this.CreateNewTab();
		});

		// メニューの開くから、ファイル選択ダイアログを出す
		OnBridgeEvent(BRIDGE_EVENT.menuOpenFile, () => {
			void this.OpenFileDialog();
		});

		// メニューの保存で、アクティブタブをディスクへ書く
		OnBridgeEvent(BRIDGE_EVENT.menuSave, () => {
			void this.SaveActiveTab();
		});

		// メニューの名前を付けて保存を始める
		OnBridgeEvent(BRIDGE_EVENT.menuSaveAs, () => {
			void this.SaveAsActiveTab();
		});

		// メニューから、アクティブタブを HTML ファイルへ書き出す
		OnBridgeEvent(BRIDGE_EVENT.menuExportHtml, () => {
			void this.ExportActiveTab('html');
		});

		// メニューから、アクティブタブを PDF へ書き出す
		OnBridgeEvent(BRIDGE_EVENT.menuExportPdf, () => {
			void this.ExportActiveTab('pdf');
		});

		// メニューから、アクティブタブの印刷 UI を出す
		OnBridgeEvent(BRIDGE_EVENT.menuPrint, () => {
			void this.PrintActiveTab();
		});

		// ネイティブの表メニューから、右クリックと同じ表操作を実行する
		OnBridgeEvent(BRIDGE_EVENT.menuTableAction, (payload) => {
			// メニューが渡した操作名。未設定なら undefined で、下で無視する
			const ACTION = (payload as { action?: unknown }).action;
			// 知っている表操作のときだけ実行する。未知の名前は無視する
			if (IsTableMenuAction(ACTION)) void this.HandleNativeTableMenuAction(ACTION);
		});

		// メニューから、ライブプレビューとソースを切り替える
		OnBridgeEvent(BRIDGE_EVENT.menuToggleViewMode, () => {
			this.ToggleActiveTabViewMode();
		});

		// メニューから、アウトラインの表示を切り替える
		OnBridgeEvent(BRIDGE_EVENT.menuToggleOutline, () => {
			this.ToggleOutline();
		});

		// メニューから、折りたためる見出しをすべて閉じる。エディタが無いときは何もしない
		OnBridgeEvent(BRIDGE_EVENT.menuCollapseAllHeadings, () => {
			// マウント済みのエディタがあるときだけ折りたたむ
			if (this.editorView) CollapseAllHeadings(this.editorView);
		});

		// メニューから、閉じた見出しをすべて開く。エディタが無いときは何もしない
		OnBridgeEvent(BRIDGE_EVENT.menuExpandAllHeadings, () => {
			// マウント済みのエディタがあるときだけ展開する
			if (this.editorView) ExpandAllHeadings(this.editorView);
		});

		// ディスク上の変更・削除・リネームを、開いているタブへ知らせる
		OnBridgeEvent(BRIDGE_EVENT.appExternalFileChanged, (payload) => {
			// 外部変更の通知。パスが無いものは無視し、種別が無いときは内容変更として扱う
			const EXTERNAL_CHANGE = payload as { filePath?: string; kind?: 'changed' | 'deleted' | 'renamed' };
			// パスがあるときだけタブへ反映する
			if (EXTERNAL_CHANGE.filePath) void this.HandleExternalFileChanged(EXTERNAL_CHANGE.filePath, EXTERNAL_CHANGE.kind ?? 'changed');
		});
		// メニューから、指定した文字コードでアクティブファイルを読み直す
		OnBridgeEvent(BRIDGE_EVENT.menuReloadWithEncoding, () => {
			void this.ReloadActiveFileWithEncoding();
		});

		// メニューから、アクティブな表示を上下に分割する
		OnBridgeEvent(BRIDGE_EVENT.menuSplitHorizontal, () => {
			this.SplitActiveView('horizontal');
		});

		// メニューから、アクティブな表示を左右に分割する
		OnBridgeEvent(BRIDGE_EVENT.menuSplitVertical, () => {
			this.SplitActiveView('vertical');
		});

		// メニューから、アクティブペインの分割を畳む
		OnBridgeEvent(BRIDGE_EVENT.menuUnsplit, () => {
			this.UnsplitActiveView();
		});

		// メニューから、検索パネルを開く
		OnBridgeEvent(BRIDGE_EVENT.menuFind, () => {
			this.OpenActiveSearchPanel('find');
		});

		// メニューから、置換パネルを開く
		OnBridgeEvent(BRIDGE_EVENT.menuReplace, () => {
			this.OpenActiveSearchPanel('replace');
		});

		// メニューから、次の検索一致へ移る。エディタが無いときは何もしない
		OnBridgeEvent(BRIDGE_EVENT.menuFindNext, () => {
			// 検索できるエディタがあるときだけ次の一致へ移る
			if (this.editorView) {
				MoveToSearchMatch(this.editorView, 'next');
			}
		});

		// メニューから、前の検索一致へ移る。エディタが無いときは何もしない
		OnBridgeEvent(BRIDGE_EVENT.menuFindPrevious, () => {
			// 検索できるエディタがあるときだけ前の一致へ移る
			if (this.editorView) {
				MoveToSearchMatch(this.editorView, 'previous');
			}
		});

		// メニューから、設定画面を開く
		OnBridgeEvent(BRIDGE_EVENT.menuOpenSettings, () => {
			void this.OpenSettings();
		});

		// メニューから CSS スニペットを読み直し、完了を通知する
		OnBridgeEvent(BRIDGE_EVENT.menuReloadCssSnippets, () => {
			void this.RefreshCssSnippets(true);
		});

		// メニューから、スニペットフォルダをエクスプローラーで開く
		OnBridgeEvent(BRIDGE_EVENT.menuOpenSnippetsFolder, () => {
			void this.OpenSnippetsFolder();
		});

		// 別ウィンドウから落とされたタブを、ドロップ位置のペインへ入れる
		OnBridgeEvent(BRIDGE_EVENT.appReceiveDetachedTab, (payload) => {
			this.ReceiveDetachedTab(payload as DetachedTabDropPayload);
		});

		// メニューから、更新があるかを今すぐ確認する
		OnBridgeEvent(BRIDGE_EVENT.menuCheckForUpdates, () => {
			void this.CheckForUpdates();
		});

		// 起動時チェックで新しい版が見つかったとき、操作付きの通知を出す
		OnBridgeEvent(BRIDGE_EVENT.updateAvailable, (payload) => {
			// 検出したリリースと配布形態。release が無い通知は出さない
			const TYPED = payload as { release?: UpdateReleaseInfo; mode?: 'installer' | 'portable' };
			// リリース詳細があるときだけ通知する。mode が無いときはインストーラ向けの案内になる
			if (TYPED.release) this.ShowUpdateAvailableToast(TYPED.release, TYPED.mode);
		});

		// ダウンロードの進捗を Toast の文面へ出す。まだ無ければキャンセル付きで作る
		OnBridgeEvent(BRIDGE_EVENT.updateDownloadProgress, (payload) => {
			// 受信バイトの進捗。percent の単位は百分率
			const PROGRESS = payload as UpdateDownloadProgress;
			// Toast に出す進捗文。percent は 0 から 100
			const MESSAGE  = `更新をダウンロード中です: ${PROGRESS.percent}%`;
			// 進捗 Toast がまだ無いときだけ、キャンセル付きで新しく出す
			if (!this.updateDownloadToast) {
				this.updateDownloadToast = ShowActionToast(MESSAGE, [
					{
						// 取得を中断する操作
						label: 'キャンセル',
						/** ネイティブ側で共有しているダウンロード用キャンセルトークンを停止する */
						OnClick: () => void InvokeBridge(BRIDGE_METHOD.updateCancelDownload)
					}
				]);
			} else {
				this.updateDownloadToast.UpdateMessage(MESSAGE);
			}
		});

		// ダウンロード完了で進捗を閉じ、今すぐ更新するか後にするかを選ばせる
		OnBridgeEvent(BRIDGE_EVENT.updateDownloadCompleted, (payload) => {
			this.DismissUpdateDownloadToast();
			// 入れた版の番号。通知に無いときは空文字で、文面の版だけが空になる
			const VERSION = (payload as { version?: string }).version ?? '';
			ShowActionToast(`バージョン ${VERSION} の更新をダウンロードしました。`, [
				// 検証済みインストーラーで更新を始める操作。onClick は閉じたあと起動する
				{
					label: '今すぐ更新' /** アプリを閉じた後に検証済みインストーラーを起動する */,
					// 閉じたあと、検証済みインストーラーを起動する
					/**
					 *
					 */
					OnClick: () => void InvokeBridge(BRIDGE_METHOD.updateApplyNow)
				},
				// 今回はインストールしない操作。onClick は通知だけ閉じる
				{
					label: '後で' /** インストーラーを起動せず通知だけ閉じる */,
					// インストーラーは起動せず、通知だけ閉じる
					/**
					 *
					 */
					OnClick: () => undefined
				}
			]);
		});

		// 更新の失敗で進捗を閉じ、理由を Toast に出す。理由が無いときは固定文
		OnBridgeEvent(BRIDGE_EVENT.updateError, (payload) => {
			this.DismissUpdateDownloadToast();
			ShowToast((payload as { message?: string }).message ?? '更新処理に失敗しました。');
		});
	}

	/**
	 * 手動で更新を確認する
	 */
	private async CheckForUpdates(): Promise<void> {
		try {
			// 更新確認の応答。release は新しい版があるときだけ入る
			const RESULT = await InvokeBridge<UpdateCheckResponse>(BRIDGE_METHOD.updateCheck);
			// 新しい版があり、かつリリース詳細があるときだけ操作付き通知にする。どちらか一方が欠けても通常の Toast にする
			if (RESULT.status === 'available' && RESULT.release) {
				this.ShowUpdateAvailableToast(RESULT.release, RESULT.mode);
				return;
			}
			ShowToast(RESULT.status === 'not-available' ? '現在のバージョンは最新です。' : (RESULT.message ?? '更新を確認できませんでした。'));
		} catch (error) {
			ShowToast(`更新を確認できませんでした: ${this.FormatError(error)}`);
		}
	}

	/**
	 * 更新検出を操作付き Toast で通知する
	 * @param release - 更新情報
	 * @param mode - 配布形態
	 */
	private ShowUpdateAvailableToast(release: UpdateReleaseInfo, mode?: 'installer' | 'portable'): void {
		// ポータブル配布か、このウィンドウがポータブル起動なら、自動更新ではなく公式ページへ案内する
		if (mode === 'portable' || this.isPortable) {
			ShowActionToast(`新しいバージョン v${release.version} があります。公式ページからポータブル ZIP 版をダウンロードしてください。`, [
				// 手動取得へ案内する操作
				{
					// ボタンに出す文言
					label: '公式ダウンロードページを開く',
					/** ポータブル版は自動更新できないため、手動取得先へ案内する */
					OnClick: () => void InvokeBridge(BRIDGE_METHOD.updateOpenOfficialPage)
				},
				// 今回の通知だけ閉じる操作。次回の確認は残す
				{
					label: '後で' /** 今回の通知だけを閉じ、次回以降の確認は維持する */,
					// 今回の通知だけを閉じ、次回の確認は残す
					/**
					 *
					 */
					OnClick: () => undefined
				},
				// 同じリリースを以後の起動時チェックから外す操作
				{
					// ボタンに出す文言
					label: 'このバージョンをスキップ',
					/** 同じリリースを次回の起動時チェックで再通知しない */
					OnClick: () => void InvokeBridge(BRIDGE_METHOD.updateSkipVersion, { version: release.version })
				}
			]);
			return;
		}

		ShowActionToast(`新しいバージョン v${release.version} があります。`, [
			// 進捗通知付きで取得を始める操作
			{
				label: 'ダウンロード' /** UIを塞がず、進捗通知付きで取得を開始する */,
				// 進捗通知付きで取得を始める
				/**
				 *
				 */
				OnClick: () => void this.DownloadUpdate()
			},
			// 同じリリースを以後の自動確認から外す操作
			{
				label: 'このバージョンをスキップ' /** 同じリリースを以後の自動確認から除外する */,
				// 同じリリースを以後の自動確認から外す
				/**
				 *
				 */
				OnClick: () => void InvokeBridge(BRIDGE_METHOD.updateSkipVersion, { version: release.version })
			}
		]);
	}

	/**
	 * 検出済み更新をダウンロードする
	 */
	private async DownloadUpdate(): Promise<void> {
		try {
			// ダウンロードの完了状態。cancelled は利用者が止めたとき true
			const RESULT = await InvokeBridge<{ success: boolean; cancelled: boolean; message?: string }>(BRIDGE_METHOD.updateDownload);
			// 利用者が止めたときは進捗を閉じて中止を知らせる
			if (RESULT.cancelled) {
				this.DismissUpdateDownloadToast();
				ShowToast(RESULT.message ?? '更新のダウンロードをキャンセルしました。');
				return;
			}
			// 失敗し、中止でもなく、理由があるときだけその文を出す。どれか一つが欠けても出さない
			if (!RESULT.success && !RESULT.cancelled && RESULT.message) ShowToast(RESULT.message);
		} catch (error) {
			this.DismissUpdateDownloadToast();
			ShowToast(`更新のダウンロードに失敗しました: ${this.FormatError(error)}`);
		}
	}

	/**
	 * 更新ダウンロード中 Toast を閉じる
	 */
	private DismissUpdateDownloadToast(): void {
		this.updateDownloadToast?.Dismiss();
		this.updateDownloadToast = null;
	}

	/**
	 * アプリ起動イベントを処理する
	 * @param payload - 起動情報
	 */
	private async HandleAppReady(payload: AppReadyPayload): Promise<void> {
		this.STATUS_ELEMENTS.version.textContent = `v${payload.version ?? 'unknown'}`;
		this.isSessionOwner                      = payload.isSessionOwner === true;
		this.isPortable                          = payload.isPortable === true || payload.config?.isPortable === true;

		// 保存済み設定があるときだけ既定値で穴を埋めて差し替える
		if (payload.config?.settings) {
			this.settings = this.MergeSettingsWithDefaults(payload.config.settings);
		}

		this.SetOutlineVisible(this.settings.outline.visible);
		this.ApplyOutlineLayout();

		// データディレクトリの場所。未設定の項目は空文字
		this.dataDirInfo = {
			// 実際に使っている場所。未設定は空文字
			dataDir: payload.config?.dataDir ?? '',
			// インストール既定の場所。未設定は空文字
			defaultDataDir: payload.config?.defaultDataDir ?? ''
		};

		// コンパイル結果。無効なルール名は rules に含めない
		const COMPILED             = CompileCustomDecorationRules(payload.config?.customDecorations);
		this.rawCustomDecorations  = payload.config?.customDecorations ?? [];
		this.customDecorationRules = COMPILED.rules;
		// 無効な装飾が 1 件でもあるとき、名前を通知する
		if (COMPILED.invalidNames.length > 0) {
			// 無効にしたルール名。通知文に並べる
			const NAMES = COMPILED.invalidNames.join(', ');
			ShowToast(`カスタム装飾ルールを無効化しました: ${NAMES}`);
		}

		ApplyTheme(payload.config?.theme ?? this.settings.theme);
		ApplyCodeFontFamily(this.settings.codeFontFamily);
		ApplyImageBorder(this.settings.imageBorder);
		this.LoadNoteViewPositions(payload.noteViewPositions);
		await this.RefreshCssSnippets(false);

		// 設定の読み込みに警告があるときだけ出す
		if (payload.config?.loadMessage) {
			ShowToast(payload.config.loadMessage);
		}
		// セッションの読み込みに警告があるときだけ出す
		if (payload.sessionLoadMessage) {
			ShowToast(payload.sessionLoadMessage);
		}

		// 起動時に開くパス。無ければ空で、後続では何も開かない
		const STARTUP_FILES = payload.files ?? [];
		// 別ウィンドウ用の起動なら、そのタブだけ開いてセッションは復元しない
		if (payload.detachedTab) {
			this.OpenDetachedTab(payload.detachedTab);
			await WriteLog('INFO', 'Detached tab window initialized.');
			return;
		}

		// セッションからタブを開けたか。開く前と、復元しないときは false
		let restored = false;
		// 保存する側のウィンドウであり、かつ前回のセッションがあるときだけ復元する。どちらか一方が欠けても新規起動のまま
		if (this.isSessionOwner && payload.session) {
			restored = await this.RestoreSession(payload.session);
			// 復元に失敗し、かつ空ではないセッションだったときだけ失敗を通知する。どちらか一方が欠けても出さない
			if (!restored && !IsEmptySessionSnapshot(payload.session)) ShowToast('前回のセッションを復元できなかったため、新しいタブで起動します。');
		}
		// 起動引数にファイルがあるとき、復元のあとにそれらのタブを開く
		if (STARTUP_FILES.length > 0) {
			await this.OpenFilePaths(STARTUP_FILES);
		}

		// 復元できておらず、かつタブが 1 つも無いときだけ空タブを作る。どちらか一方が欠けても作らない
		if (!restored && this.tabs.length === 0) await this.CreateNewTab();
		await WriteLog('INFO', 'Editor shell initialized.');
	}

	/**
	 * 別ウィンドウから引き渡されたタブ状態を復元する
	 * @param payload - 別ウィンドウから渡されたタブの本文と表示状態
	 */
	private OpenDetachedTab(payload: DetachedTabPayload): void {
		// 別ウィンドウから渡された状態のタブ。未保存なら filePath は null
		const TAB = this.CreateDetachedTabRuntime(payload);
		this.tabs.push(TAB);
		this.AddTabToPane(TAB, this.activePaneId);
		this.ActivateTab(TAB.tabId, this.activePaneId);
	}

	/**
	 * 引き渡しペイロードからタブ実行状態を生成する
	 * @param payload - 復元するタブの本文、パス、表示モード
	 * @returns 実行中のタブ。文書は渡された本文で作る
	 */
	private CreateDetachedTabRuntime(payload: DetachedTabPayload): TabRuntime {
		// 渡された本文と表示状態から作るタブ。未保存なら filePath は null
		const TAB     = this.CreateTabRuntime({
			// 保存先。未保存は null
			filePath: payload.filePath,
			// エディタへ載せる本文。改行は LF
			text: payload.text,
			// 保存に使う文字コード
			encoding: payload.encoding,
			// 主要な改行
			eol: payload.eol,
			// 行ごとに改行が混ざっているか
			eolMixed: payload.eolMixed,
			// 閾値を超えるファイルか
			largeFile: payload.largeFile,
			// このタブの表示モード
			viewMode: payload.viewMode,
			// 行ごとの改行。引き渡されたマップをそのまま使う
			lineEols: payload.lineEols
		});
		TAB.title     = payload.title;
		TAB.savedText = payload.savedText;
		TAB.dirty     = payload.dirty;
		return TAB;
	}

	/**
	 * 既存ウィンドウへ渡されたタブをドロップ位置へ配置する
	 * @param payload - ドロップ先の画面座標と、移すタブの状態
	 */
	private ReceiveDetachedTab(payload: DetachedTabDropPayload): void {
		// 落としたタブ。未保存なら filePath は null
		const TAB          = this.CreateDetachedTabRuntime(payload.tab);
		// ドロップ座標の要素。画面外なら null
		const TARGET       = document.elementFromPoint(payload.clientX, payload.clientY);
		// HTML 要素でないときは null。テキストノードはタブバー判定に使わない
		const ELEMENT      = TARGET instanceof HTMLElement ? TARGET : null;
		// 座標がタブバー上ならその要素。外なら null
		const TAB_BAR      = ELEMENT?.closest<HTMLElement>('.tms-mde-pane-tab-bar');
		// 座標を含むペイン。ペイン外なら null
		const PANE_ELEMENT = ELEMENT?.closest<HTMLElement>('.tms-mde-editor-pane');
		// 挿入先のペイン ID。タブバーもペインも無ければ undefined
		const PANE_ID      = (TAB_BAR?.dataset.paneId ?? PANE_ELEMENT?.dataset.paneId) as PaneId | undefined;

		this.tabs.push(TAB);
		// 知っているペインならそこへ、無ければアクティブペインへ入れる
		const TARGET_PANE_ID = PANE_ID && this.PANES.has(PANE_ID) ? PANE_ID : this.activePaneId;
		// タブバー上ならマウス位置の挿入位置。バーが無いときは末尾。単位はタブの件数
		const TARGET_INDEX   = TAB_BAR ? this.CalculateTabBarDropIndex(TAB_BAR, payload.clientX) : (this.PANES.get(TARGET_PANE_ID)?.tabIds.length ?? 0);
		this.AddTabToPane(TAB, TARGET_PANE_ID);
		// 挿入先ペイン。直前に選んだ ID が無いときは undefined
		const PANE = this.PANES.get(TARGET_PANE_ID);
		// ペインがあるときだけ、末尾に足したタブをドロップ位置へ移す
		if (PANE) {
			PANE.tabIds = PANE.tabIds.filter((tabId) => tabId !== TAB.tabId);
			PANE.tabIds.splice(Math.min(TARGET_INDEX, PANE.tabIds.length), 0, TAB.tabId);
		}
		this.ActivateTab(TAB.tabId, TARGET_PANE_ID);
	}

	// ----------------------------------------------
	// 設定と外観
	// ----------------------------------------------

	/**
	 * 設定モーダルを開く
	 */
	private async OpenSettings(): Promise<void> {
		// 設定画面が既に開いているときは、二重に出さない
		if (document.querySelector('.tms-mde-settings-backdrop')) {
			return;
		}

		try {
			// ディスク上の設定一式。失敗したときは下の catch でダイアログにする
			const CONFIG     = await InvokeBridge<ConfigGetResponse>(BRIDGE_METHOD.configGet);
			this.dataDirInfo = CONFIG.dataDirInfo;
			this.isPortable  = CONFIG.isPortable === true || CONFIG.dataDirInfo.isPortable === true;
			this.cssSnippets = await InvokeBridge<CssSnippetsResponse>(BRIDGE_METHOD.cssSnippetsList);
			// 設定画面へ渡す現在値と、保存直後の反映先
			const MODAL      = new SettingsModal({
				// 保存済みの画面設定
				settings: CONFIG.config.settings,
				// 無効なルールも含む装飾。画面側で編集する
				customDecorations: CONFIG.config.customDecorations,
				// データディレクトリの場所
				dataDirInfo: CONFIG.dataDirInfo,
				// ポータブル起動か
				isPortable: this.isPortable,
				// 読み込んだ CSS スニペット。未取得のままなら空
				cssSnippets: this.cssSnippets,
				// 添付フォルダの既定。未設定は空文字
				defaultAttachmentFolder: CONFIG.defaultAttachmentFolder ?? '',
				/** 保存済み設定を実行中のテーマ・エディタ構成へ即時反映する */
				OnSettingsApplied: (settings) => this.ApplySettings(settings),
				/** 正規表現ルールを再コンパイルし、開いている全ペインへ配布する */
				OnCustomDecorationsApplied: (rules) => this.ApplyCustomDecorations(rules),
				/** CSS差し替え後に計測を要求し、装飾による高さ変更を再計算させる */
				OnCssSnippetsApplied: (response) => {
					this.cssSnippets = response;
					ApplyCssSnippets(response);
					this.RequestEditorMeasure();
				},
				/** メニューバーを戻し、開いているあいだフォーカスを受けなかった前面ペインのエディタへ入力先を戻す */
				OnClosed: () => {
					this.SetShellMenuEnabled(true);
					this.editorView?.focus();
				}
			});
			MODAL.Open();
			// 開いているあいだ、メニューバーから背面のノートを操作させない。開けなかったときは止めない
			this.SetShellMenuEnabled(false);
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
		}
	}

	/**
	 * 保存済み設定を既存タブ・全ペインへ反映する
	 * @param settings - 保存済み設定
	 */
	private ApplySettings(settings: AppSettings): void {
		this.PersistActiveEditorState();

		this.settings = this.MergeSettingsWithDefaults(settings);
		ApplyTheme(this.settings.theme);
		ApplyCodeFontFamily(this.settings.codeFontFamily);
		ApplyImageBorder(this.settings.imageBorder);

		this.tabs.forEach((tab) => {
			tab.editorState = this.ReconfigurePaneEditorState(tab, tab.editorState, tab.viewMode);
			this.PANES.forEach((pane) => {
				// そのペインが持つ、このタブの状態。ペインに無ければ undefined
				const STATE = pane.editorStates.get(tab.tabId);
				// ペインに状態があるときだけ、新しい設定で組み直す
				if (STATE) pane.editorStates.set(tab.tabId, this.ReconfigurePaneEditorState(tab, STATE, pane.viewModes.get(tab.tabId) ?? tab.viewMode));
			});
		});

		// 表示中のタブがあるときだけ、エディタをマウントし直す
		if (this.GetActiveTab()) {
			this.MountActiveEditor();
		}

		this.ApplyOutlineLayout();
		this.RefreshStatusBar();
	}

	/**
	 * アウトラインパネルの左右配置と幅を設定へ反映する
	 */
	private ApplyOutlineLayout(): void {
		// 作業領域が無い描画前は、左右と幅を当てられない
		if (!this.WORKSPACE_ELEMENT) {
			return;
		}

		this.WORKSPACE_ELEMENT.classList.toggle('is-outline-left', this.settings.outline?.side === 'left');
		this.ApplyOutlineWidth(this.settings.outline.width);
	}

	/**
	 * アウトライン境界のドラッグを開始する
	 * @param event - ポインターイベント
	 */
	private StartOutlineResize(event: PointerEvent): void {
		// 左ボタンであり、かつドラッグ中でないときだけ始める。どちらか一方が欠けても始めない
		if (event.button !== 0 || this.outlineResizePointerId !== null) return;

		event.preventDefault();
		this.outlineResizePointerId  = event.pointerId;
		this.outlineResizeStartWidth = this.OUTLINE_PANEL_ELEMENT.getBoundingClientRect().width;
		this.OUTLINE_RESIZER_ELEMENT.setPointerCapture(event.pointerId);
		document.body.classList.add('is-outline-resizing');
	}

	/**
	 * ドラッグ位置をアウトライン幅へ反映する
	 * @param event - ポインターイベント
	 */
	private ResizeOutline(event: PointerEvent): void {
		// 開始したポインター以外の移動では幅を変えない
		if (event.pointerId !== this.outlineResizePointerId) return;

		// 作業領域の矩形。幅の割合を出す基準
		const RECT  = this.WORKSPACE_ELEMENT.getBoundingClientRect();
		// ポインター位置から求めた幅。単位は CSS ピクセル
		const WIDTH = CalculateOutlineWidth(event.clientX, RECT.left, RECT.width, this.settings.outline.side);
		this.ApplyOutlineWidth(WIDTH);
	}

	/**
	 * アウトライン境界のドラッグを終了する
	 * @param event - ポインターイベント
	 * @param save - 最終幅を保存するか
	 */
	private FinishOutlineResize(event: PointerEvent, save: boolean): void {
		// 開始したポインター以外の終了では、ドラッグを片付けない
		if (event.pointerId !== this.outlineResizePointerId) return;

		// キャプチャを持っているときだけ解放する。未取得の終了では何もしない
		if (this.OUTLINE_RESIZER_ELEMENT.hasPointerCapture(event.pointerId)) {
			this.OUTLINE_RESIZER_ELEMENT.releasePointerCapture(event.pointerId);
		}
		this.outlineResizePointerId = null;
		document.body.classList.remove('is-outline-resizing');

		// キャンセル終了のときは、ドラッグ開始時の幅へ戻して保存しない
		if (!save) {
			this.ApplyOutlineWidth(this.outlineResizeStartWidth);
			return;
		}

		void this.PersistOutlineWidth(this.OUTLINE_PANEL_ELEMENT.getBoundingClientRect().width);
	}

	/**
	 * キーボードでアウトライン幅を調整する
	 * @param event - キーボードイベント
	 */
	private ResizeOutlineWithKeyboard(event: KeyboardEvent): void {
		// 左右以外のキーでは幅を変えない
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

		event.preventDefault();
		// 右が正。左は負。単位は方向だけで、ピクセルではない
		const DIRECTION   = event.key === 'ArrowRight' ? 1 : -1;
		// アウトラインが左にあるときは右キーで広げる。右にあるときは符号を反転する
		const SIDE_FACTOR = this.settings.outline.side === 'left' ? 1 : -1;
		// いまの幅。単位は CSS ピクセル
		const CURRENT     = this.OUTLINE_PANEL_ELEMENT.getBoundingClientRect().width;
		// 一段動かしたあとの幅。単位は CSS ピクセル
		const WIDTH       = CURRENT + DIRECTION * SIDE_FACTOR * OUTLINE_KEYBOARD_RESIZE_STEP;
		this.ApplyOutlineWidth(WIDTH);
		void this.PersistOutlineWidth(this.OUTLINE_PANEL_ELEMENT.getBoundingClientRect().width);
	}

	/**
	 * アウトライン幅を画面へ反映する
	 * @param width - 幅（px）
	 */
	private ApplyOutlineWidth(width: number): void {
		// 作業領域に収まるようクランプした幅。単位は CSS ピクセル
		const NORMALIZED = ClampOutlineWidth(width, this.WORKSPACE_ELEMENT.getBoundingClientRect().width);
		this.WORKSPACE_ELEMENT.style.setProperty('--tms-mde-outline-width', `${NORMALIZED}px`);
		this.OUTLINE_RESIZER_ELEMENT.setAttribute('aria-valuenow', String(NORMALIZED));
	}

	/**
	 * 調整後のアウトライン幅を設定へ保存する
	 * @param width - 幅（px）
	 */
	private async PersistOutlineWidth(width: number): Promise<void> {
		// 保存する幅。単位は CSS ピクセル。作業領域を超える値はクランプする
		const NORMALIZED = ClampOutlineWidth(width, this.WORKSPACE_ELEMENT.getBoundingClientRect().width);
		try {
			// 幅だけを部分保存した応答。失敗時は config が無い
			const RESULT = await InvokeBridge<SaveConfigResponse>(BRIDGE_METHOD.configUpdate, {
				settings: { outline: { width: NORMALIZED } }
			});
			// 保存できていない、または戻りの設定が無いときは画面を更新しない
			if (!RESULT.success || !RESULT.config) throw new Error(RESULT.message ?? 'アウトライン幅を保存できませんでした。');

			this.settings = this.MergeSettingsWithDefaults(RESULT.config.settings);
			this.ApplyOutlineWidth(this.settings.outline.width);
		} catch (error) {
			ShowToast(this.FormatError(error));
		}
	}

	/**
	 * 保存済みカスタム装飾ルールを既存タブ・全ペインへ反映する
	 * @param rules - 保存済みルール
	 */
	private ApplyCustomDecorations(rules: CustomDecorationRule[]): void {
		// コンパイル結果。無効なルール名は rules に含めない
		const COMPILED             = CompileCustomDecorationRules(rules);
		this.rawCustomDecorations  = rules;
		this.customDecorationRules = COMPILED.rules;
		this.ApplySettings(this.settings);
		// 無効な装飾が 1 件でもあるとき、名前を通知する
		if (COMPILED.invalidNames.length > 0) {
			ShowToast(`カスタム装飾ルールを無効化しました: ${COMPILED.invalidNames.join(', ')}`);
		}
	}

	/**
	 * CSSスニペットを再読込し、Web UIへ適用する
	 * @param notify - 完了通知を表示するか
	 */
	private async RefreshCssSnippets(notify: boolean): Promise<void> {
		try {
			this.cssSnippets = await InvokeBridge<CssSnippetsResponse>(BRIDGE_METHOD.cssSnippetsList);
			ApplyCssSnippets(this.cssSnippets);
			this.RequestEditorMeasure();
			// 呼び出し元が完了通知を求めたときだけ、結果を出す
			if (notify) {
				// 再読込の成否。エラー文と通常文を分ける
				const STATUS = GetCssSnippetsReloadStatus(this.cssSnippets);
				// スニペット自体のエラーはダイアログにする
				if (STATUS.isError) {
					ShowErrorMessage(STATUS.message);
				} else {
					ShowToast(STATUS.message);
				}
			}
		} catch (error) {
			// 読み込み失敗を通知するのは、利用者が再読込を頼んだときだけ
			if (notify) {
				ShowErrorMessage(this.FormatError(error));
			}
		}
	}

	/**
	 * CSS変更後、全ペインのCodeMirror高さ情報を次フレームで再計測する
	 */
	private RequestEditorMeasure(): void {
		window.requestAnimationFrame(() => {
			this.EDITOR_VIEWS.forEach((view) => view.requestMeasure());
		});
	}

	/**
	 * CSSスニペットフォルダを開く
	 */
	private async OpenSnippetsFolder(): Promise<void> {
		try {
			await InvokeBridge(BRIDGE_METHOD.cssSnippetsOpenFolder);
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
		}
	}

	/**
	 * 設定画面や確認ダイアログなど、背面を覆うダイアログを開いているかを返す
	 * 開いているあいだは、背面のノートへのショートカットとファイルのドロップを受け付けない
	 * @returns ダイアログの背面が文書にあれば true
	 */
	private IsModalDialogOpen(): boolean {
		return document.querySelector('.tms-mde-dialog-backdrop') !== null;
	}

	/**
	 * ネイティブのメニューバーと、シェルが先に取るショートカットを使えるか切り替える
	 * シェルが応答しなくても画面の操作は止めない。失敗はログにだけ残す
	 * @param enabled - false で止め、true で戻す
	 */
	private SetShellMenuEnabled(enabled: boolean): void {
		void InvokeBridge(BRIDGE_METHOD.uiSetShellMenuEnabled, { enabled }).catch((error: unknown) => {
			void WriteLog('WARN', `Shell menu state update failed: ${this.FormatError(error)}`);
		});
	}

	/**
	 * 欠落したネスト設定を既定値で補完する
	 * @param settings - 設定
	 * @returns 補完後設定
	 */
	private MergeSettingsWithDefaults(settings: AppSettings): AppSettings {
		// 欠落した入れ子を既定で埋めた設定。引数のオブジェクトは変えない
		return {
			// 既定値を下地にする
			...DEFAULT_SETTINGS,
			// 渡された値で上書きする。入れ子の穴は下の個別補完まで既定のまま
			...settings,
			// 未設定なら行末記号を出す
			showEolMarkers: settings.showEolMarkers ?? true,
			// 空白だけのフォント名は既定のコード用フォントに戻す
			codeFontFamily: settings.codeFontFamily?.trim() || DEFAULT_CODE_FONT_FAMILY,
			// 更新確認の入れ子。片側にしか無い項目は他方で補う
			update: {
				// 既定の確認とスキップ
				...DEFAULT_SETTINGS.update,
				// 保存済みの上書き。無い項目は既定のまま
				...settings.update
			},
			// 有効な CSS スニペット名。未設定は空
			cssSnippets: {
				...DEFAULT_SETTINGS.cssSnippets,
				...settings.cssSnippets
			},
			// アウトラインの表示と幅。幅が無いときは既定幅
			outline: {
				...DEFAULT_SETTINGS.outline,
				...settings.outline
			},
			// 書き出しの体裁。入れ子の outline は別途補う
			export: {
				...DEFAULT_SETTINGS.export,
				...settings.export,
				// 書き出し側のアウトライン。export 自体が無いときは既定だけ
				outline: {
					...DEFAULT_SETTINGS.export.outline,
					...settings.export?.outline
				}
			},
			// 外部ブラウザ。未設定の項目は既定のまま
			externalBrowser: {
				...DEFAULT_SETTINGS.externalBrowser,
				...settings.externalBrowser
			},
			// ショートカット。保存に無いキーは既定の割り当て
			keybindings: {
				...DEFAULT_SETTINGS.keybindings,
				...settings.keybindings
			},
			// 検索の挙動。未設定の項目は既定のまま
			search: {
				...DEFAULT_SETTINGS.search,
				...settings.search
			},
			// 画像の枠。未設定の項目は既定のまま
			imageBorder: {
				...DEFAULT_SETTINGS.imageBorder,
				...settings.imageBorder
			},
			// 番号付きリストの採番ルール。欠けた階層と未知の値は既定で埋める
			listNumbering: ResolveListNumbering(settings.listNumbering),
			// コンテキストメニュー。壊れた保存値は正規化して欠落を埋める
			contextMenu: NormalizeContextMenuSettings(settings.contextMenu)
		};
	}

	// ----------------------------------------------
	// タブとファイル
	// ----------------------------------------------

	/**
	 * 新規タブを作成する
	 */
	public async CreateNewTab(): Promise<void> {
		// 新規タブの改行。設定が lf 以外なら crlf
		const DEFAULT_EOL = this.ParseDefaultEol(this.settings.newFileEol);
		// 空本文の行と改行。空文字なので行は 1 つ
		const SPLIT       = SplitPreservingEol('');
		// CodeMirror に渡す LF 本文
		const CM6_TEXT    = ToCm6Text(SPLIT.lines, SPLIT.eols);
		// まだパスの無い空タブ
		const TAB         = this.CreateTabRuntime({
			// 未保存なのでパスは null
			filePath: null,
			// 空の本文
			text: CM6_TEXT,
			// 設定の既定文字コード
			encoding: this.ParseDefaultEncoding(this.settings.newFileEncoding),
			// 設定の既定改行
			eol: DEFAULT_EOL,
			// 空タブは改行が混ざらない
			eolMixed: false,
			// 空タブは大ファイルにしない
			largeFile: false,
			// 設定の既定表示モード
			viewMode: this.settings.defaultViewMode,
			// 空本文を既定改行で揃えた行末
			lineEols: CreateUniformLineEols(CM6_TEXT, DEFAULT_EOL)
		});

		this.tabs.push(TAB);
		this.AddTabToPane(TAB, this.activePaneId);
		this.ActivateTab(TAB.tabId, this.activePaneId);
	}

	/**
	 * ファイル選択ダイアログで開く
	 */
	public async OpenFileDialog(): Promise<void> {
		try {
			// ダイアログの結果。キャンセル時は file が無い
			const RESULT = await InvokeBridge<{ canceled: boolean; file?: TextFileInfo }>(BRIDGE_METHOD.fileOpenDialog);
			// キャンセルか、ファイルが選ばれなかったときはタブを増やさない
			if (RESULT.canceled || !RESULT.file) {
				return;
			}

			await this.OpenTextFileInfo(RESULT.file);
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
		}
	}

	/**
	 * パス指定でファイルを開く
	 * @param filePaths - ファイルパス一覧
	 */
	public async OpenFilePaths(filePaths: string[]): Promise<void> {
		for (const FILE_PATH of filePaths) {
			try {
				// 読んだファイル。開けないパスは catch で最近使った一覧から外す
				const FILE = await InvokeBridge<TextFileInfo>(BRIDGE_METHOD.fileOpen, { filePath: FILE_PATH });
				await this.OpenTextFileInfo(FILE);
			} catch (error) {
				ShowErrorMessage(this.FormatError(error));
				await InvokeBridge(BRIDGE_METHOD.recentRemove, { filePath: FILE_PATH });
			}
		}
	}

	/**
	 * 読み込み済みファイル情報からタブを開く
	 * 既に開いているタブでも、開く操作なら recentFiles の先頭へ書き出す
	 * @param file - ファイル情報
	 */
	private async OpenTextFileInfo(file: TextFileInfo): Promise<void> {
		// 同じパスで既に開いているタブ。大文字小文字は区別しない。無ければ undefined
		const EXISTING = this.tabs.find((tab) => tab.filePath && tab.filePath.toLowerCase() === file.filePath.toLowerCase());

		// 既に開いていれば新しいタブは作らず、そのペインを前面にする
		if (EXISTING) {
			// そのタブがあるペイン。見つからなければアクティブペイン
			const PANE_ID = this.FindPaneContainingTab(EXISTING.tabId) ?? this.activePaneId;
			this.ActivateTab(EXISTING.tabId, PANE_ID);
		} else {
			// 読込結果から作った新しいタブ
			const TAB = this.CreateTabRuntimeFromTextFile(file);

			this.tabs.push(TAB);
			this.AddTabToPane(TAB, this.activePaneId);
			this.ActivateTab(TAB.tabId, this.activePaneId);
		}

		await InvokeBridge(BRIDGE_METHOD.recentAdd, { filePath: file.filePath });
	}

	/**
	 * 保存済みセッションをディスク上の最新ファイル内容で復元する
	 * @param value - session.json から読んだ未検証の値
	 * @returns タブを 1 件以上開けたとき true。形式が壊れている、または全部開けないときは false
	 */
	private async RestoreSession(value: unknown): Promise<boolean> {
		// 検証済みセッション。形式が壊れていれば null
		const SESSION = NormalizeSessionSnapshot(value);
		// 壊れたセッションは復元しない
		if (!SESSION) return false;

		// ディスクから開けたタブ。同じパスは 1 件にまとめる
		const RESTORED_TABS: TabRuntime[] = [];
		// セッション上のタブ ID から、開いた実行時タブ
		const RUNTIME_BY_SESSION_TAB_ID   = new Map<string, TabRuntime>();
		// パスの小文字から、先に開いた実行時タブ。同じファイルの重複を畳む
		const RUNTIME_BY_PATH             = new Map<string, TabRuntime>();
		// 開けなかったタブの件数。0 は全部開けた
		let skippedCount                  = 0;

		for (const SAVED_TAB of SESSION.tabs) {
			try {
				// パス比較用のキー。大文字小文字は区別しない
				const PATH_KEY = SAVED_TAB.filePath.toLowerCase();
				// 同じパスを既に開いていればそのタブ。無ければ undefined
				let tab        = RUNTIME_BY_PATH.get(PATH_KEY);
				// まだ開いていないパスのときだけディスクから読む
				if (!tab) {
					// ディスク上の最新内容
					const FILE                = await InvokeBridge<TextFileInfo>(BRIDGE_METHOD.fileOpen, { filePath: SAVED_TAB.filePath });
					// セッションが覚えていた表示モード。無ければ設定の既定
					const PREFERRED_VIEW_MODE = this.FindSessionViewMode(SESSION, SAVED_TAB.tabId);
					tab                       = this.CreateTabRuntimeFromTextFile(FILE, PREFERRED_VIEW_MODE);
					RESTORED_TABS.push(tab);
					RUNTIME_BY_PATH.set(PATH_KEY, tab);
				}
				RUNTIME_BY_SESSION_TAB_ID.set(SAVED_TAB.tabId, tab);
			} catch (error) {
				skippedCount++;
				void WriteLog('WARN', `Session tab skipped: ${SAVED_TAB.filePath}: ${this.FormatError(error)}`);
			}
		}

		// 開けたタブだけで組み直したペイン
		const RESTORED_PANES = new Map<PaneId, PaneRuntime>();
		for (const SAVED_PANE of SESSION.panes) {
			// このペインに残すタブ ID。開けなかったものと重複は除く
			const TAB_IDS: string[] = [];
			// タブ ID から、このペイン用のエディタ状態
			const EDITOR_STATES     = new Map<string, EditorState>();
			// タブ ID から、このペインの表示モード
			const VIEW_MODES        = new Map<string, ViewMode>();
			for (const SAVED_TAB_ID of SAVED_PANE.tabIds) {
				// セッション ID に対応する実行時タブ。開けていなければ undefined
				const TAB = RUNTIME_BY_SESSION_TAB_ID.get(SAVED_TAB_ID);
				// タブが無い、またはこのペインに既にあるときは飛ばす。どちらか一方でも飛ばす
				if (!TAB || TAB_IDS.includes(TAB.tabId)) continue;
				// 大ファイルはソース固定。それ以外はセッションのモード、無ければタブのモード
				const VIEW_MODE = TAB.largeFile ? 'source' : (SAVED_PANE.viewModes[SAVED_TAB_ID] ?? TAB.viewMode);
				TAB_IDS.push(TAB.tabId);
				VIEW_MODES.set(TAB.tabId, VIEW_MODE);
				EDITOR_STATES.set(TAB.tabId, this.CreatePaneEditorState(TAB, TAB.editorState.doc.toString(), VIEW_MODE));
			}
			// 1 件も残らないペインは作らない
			if (TAB_IDS.length === 0) continue;
			// セッションが選んでいたタブ。開けていなければ undefined
			const ACTIVE_TAB    = RUNTIME_BY_SESSION_TAB_ID.get(SAVED_PANE.activeTabId);
			// 復元後に選ぶタブ ID。セッションの選択が残っていなければ先頭
			const ACTIVE_TAB_ID = ACTIVE_TAB && TAB_IDS.includes(ACTIVE_TAB.tabId) ? ACTIVE_TAB.tabId : TAB_IDS[0];
			// 復元したペイン。選択タブが残っていなければ先頭
			RESTORED_PANES.set(SAVED_PANE.paneId, {
				// セッションが付けていたペイン ID
				paneId: SAVED_PANE.paneId,
				// 残ったタブの並び
				tabIds: TAB_IDS,
				// 選択タブ。残っていなければ先頭
				activeTabId: ACTIVE_TAB_ID,
				// ペインごとのエディタ状態
				editorStates: EDITOR_STATES,
				// ペインごとの表示モード
				viewModes: VIEW_MODES,
				// 選択履歴。セッションは履歴を持たないため、選択中のタブだけから始める
				recentTabIds: [ACTIVE_TAB_ID]
			});
		}

		// 空になったペインを除いた分割木。残るペインが無ければ null
		const PANE_LAYOUT = PrunePaneLayout(SESSION.paneLayout, new Set(RESTORED_PANES.keys()));
		// 木が作れない、またはペインが 0 のときは復元しない。どちらか一方でも中止する
		if (!PANE_LAYOUT || RESTORED_PANES.size === 0) return false;

		this.EDITOR_VIEWS.forEach((view) => view.destroy());
		this.EDITOR_VIEWS.clear();
		this.PANES.clear();
		RESTORED_PANES.forEach((pane, paneId) => this.PANES.set(paneId, pane));
		// いずれかのペインに載ったタブ ID。載らないタブは捨てる
		const USED_TAB_IDS = new Set([...RESTORED_PANES.values()].flatMap((pane) => pane.tabIds));
		this.tabs          = RESTORED_TABS.filter((tab) => USED_TAB_IDS.has(tab.tabId));
		this.paneLayout    = PANE_LAYOUT;
		this.activePaneId  = RESTORED_PANES.has(SESSION.activePaneId) ? SESSION.activePaneId : RESTORED_PANES.keys().next().value!;
		this.activeTabId   = RESTORED_PANES.get(this.activePaneId)?.activeTabId ?? this.tabs[0]?.tabId ?? null;
		this.MountActiveEditor();
		this.RefreshStatusBar();
		void this.UpdateWindowTitle();

		// 開けなかったタブが 1 件でもあるときだけ、件数を通知する
		if (skippedCount > 0) ShowToast(`前回のタブ ${skippedCount} 件を復元できませんでした。ファイルが移動または削除されていないか確認してください。`);
		await WriteLog('INFO', `Session restored: ${this.tabs.length} tabs, ${this.PANES.size} panes.`);
		return this.tabs.length > 0;
	}

	/**
	 * セッション内で最初に指定された表示モードを返す
	 * @param session - 復元中のセッション
	 * @param tabId - 表示モードを探すタブ ID
	 * @returns そのタブを含む最初のペインに記録された表示モード。無ければ設定の既定
	 */
	private FindSessionViewMode(session: SessionSnapshot, tabId: string): ViewMode {
		for (const PANE of session.panes) {
			// そのタブを含む最初のペインの表示モード。記録が無ければ設定の既定
			if (PANE.tabIds.includes(tabId)) return PANE.viewModes[tabId] ?? this.settings.defaultViewMode;
		}
		return this.settings.defaultViewMode;
	}

	/**
	 * ファイル読込結果をタブランタイムへ変換する
	 * @param file - C# が読んだファイル
	 * @param preferredViewMode - セッションが覚えていた表示モード。省略時は設定の既定
	 * @returns 読込結果から作ったタブ
	 */
	private CreateTabRuntimeFromTextFile(file: TextFileInfo, preferredViewMode: ViewMode = this.settings.defaultViewMode): TabRuntime {
		// ファイルサイズ。通知に無ければ本文の UTF-8 バイト数。単位はバイト
		const SIZE_BYTES      = file.fileSizeBytes ?? new TextEncoder().encode(file.text).length;
		// 大ファイル判定の閾値。設定は MiB、ここではバイト
		const THRESHOLD_BYTES = this.settings.largeFileThresholdMb * 1024 * 1024;
		// 閾値以上なら true。ライブプレビューを使わない
		const LARGE_FILE      = IsLargeFile(SIZE_BYTES, THRESHOLD_BYTES);
		// 大ファイルはソース固定。それ以外は希望の表示モード
		const VIEW_MODE       = LARGE_FILE ? 'source' : preferredViewMode;
		// 行と、行ごとの改行
		const SPLIT           = SplitPreservingEol(file.text);
		// CodeMirror に渡す LF 本文
		const CM6_TEXT        = ToCm6Text(SPLIT.lines, SPLIT.eols);
		// 読込結果から作るタブ
		return this.CreateTabRuntime({
			// 開いたパス
			filePath: file.filePath,
			// LF に揃えた本文
			text: CM6_TEXT,
			// 読込に使った文字コード
			encoding: file.encoding,
			// 主要な改行
			eol: file.primaryEol,
			// 行ごとに改行が混ざっているか
			eolMixed: file.eolMixed,
			// 大ファイルか
			largeFile: LARGE_FILE,
			// このタブの表示モード
			viewMode: VIEW_MODE,
			// 行ごとの改行
			lineEols: SPLIT.eols
		});
	}

	/**
	 * タブをアクティブ化する
	 * @param tabId - タブ ID
	 * @param paneId - ペイン ID
	 * @param options - ユーザ操作なら recentFiles を更新する
	 */
	public ActivateTab(tabId: string, paneId: PaneId = this.activePaneId, options: { recordRecent?: boolean } = {}): void {
		// 切り替えるタブ。ID が無ければ undefined
		const NEXT_TAB = this.tabs.find((tab) => tab.tabId === tabId);
		// 切り替え先ペイン。ID が無ければ undefined
		const PANE     = this.PANES.get(paneId);
		// タブとペインの両方が揃わないと切り替えない。どちらか一方が欠けても切り替えない
		if (!NEXT_TAB || !PANE) {
			return;
		}

		// すでにそのペインでそのタブが前面か。recentFiles の再書き込みを省く
		const ALREADY_ACTIVE = PANE.activeTabId === tabId && this.activePaneId === paneId;

		// タブを離れる操作は、復元追従中でも現在画面の実測位置を残す意思表示になる
		this.PersistActiveEditorState(true);
		void this.FlushNoteViewPositions();
		// そのペインにまだ無いタブは、先に登録する
		if (!PANE.tabIds.includes(tabId)) this.AddTabToPane(NEXT_TAB, paneId);
		// 閉じたときに戻れるよう、このペインで直近に選んだタブとして積む
		PANE.recentTabIds = RecordTabFocus(PANE.recentTabIds, tabId);
		PANE.activeTabId  = tabId;
		this.activePaneId = paneId;
		this.activeTabId  = tabId;
		this.RenderTabBar();
		this.MountActiveEditor();
		this.RefreshStatusBar();
		void this.UpdateWindowTitle();

		// ユーザー操作であり、パスがあり、かつ別のタブから移ったときだけ最近使ったファイルを更新する。どれか一つが欠けても更新しない
		if (options.recordRecent && NEXT_TAB.filePath && !ALREADY_ACTIVE) {
			void InvokeBridge(BRIDGE_METHOD.recentAdd, { filePath: NEXT_TAB.filePath });
		}
	}

	/**
	 * タブを閉じる
	 * @param tabId - タブ ID
	 * @param paneId - ペイン ID
	 * @param skipConfirm - 未保存確認を省略する場合true
	 * @param transferred - 別ウィンドウへの転送完了後に閉じる場合true
	 * @returns 閉じた場合 true
	 */
	public async CloseTab(tabId: string, paneId: PaneId = this.activePaneId, skipConfirm = false, transferred = false): Promise<boolean> {
		// 閉じるタブ。ID が無ければ undefined
		const TAB  = this.tabs.find((entry) => entry.tabId === tabId);
		// 閉じるペイン。ID が無ければ undefined
		const PANE = this.PANES.get(paneId);
		// タブとペインがあり、かつそのペインがそのタブを持つときだけ閉じる。どれか一つが欠けても閉じない
		if (!TAB || !PANE || !PANE.tabIds.includes(tabId)) {
			return false;
		}

		// このタブを表示しているペインの数。1 のときだけタブ自体を捨てる
		const OCCURRENCE_COUNT = [...this.PANES.values()].filter((entry) => entry.tabIds.includes(tabId)).length;
		// 確認を省略せず、最後の 1 枚であり、かつ未保存のときだけ保存を尋ねる。どれか一つが欠けても尋ねない
		if (!skipConfirm && OCCURRENCE_COUNT === 1 && TAB.dirty) {
			// 保存、破棄、キャンセルのいずれか
			const CHOICE = await ShowCloseConfirmDialog(TAB.title);
			// キャンセルはタブを残す
			if (CHOICE === 'cancel') {
				return false;
			}

			// 保存を選んだときだけディスクへ書く。失敗したら閉じない
			if (CHOICE === 'save') {
				// 保存できたか。false ならタブを残す
				const SAVED = await this.SaveTab(tabId);
				// 保存できなければ閉じない
				if (!SAVED) {
					return false;
				}
			}
		}

		// 閉じる前の並びでの位置。選択中だったときの次のタブを決めるのに使う
		const CLOSED_INDEX = PANE.tabIds.indexOf(tabId);
		PANE.tabIds        = PANE.tabIds.filter((entry) => entry !== tabId);
		PANE.editorStates.delete(tabId);
		PANE.viewModes.delete(tabId);
		// 最後のペインから外れたときだけ、タブ本体と未保存の表示位置を捨てる
		if (OCCURRENCE_COUNT === 1) {
			this.tabs = this.tabs.filter((entry) => entry.tabId !== tabId);
			this.UNTITLED_NOTE_VIEW_POSITIONS.delete(tabId);
		}

		// タブが 0 になったときは、ウィンドウを閉じるか空タブを作る
		if (this.tabs.length === 0) {
			// 最後のタブを閉じたらアプリも閉じる設定であり、かつ別ウィンドウへの移動ではないときだけ終了を許す
			if (ShouldCloseWindowAfterTabRemoval(this.tabs.length, this.settings.closeAppWhenLastTabClosed, transferred)) {
				await this.PersistSession();
				await this.FlushNoteViewPositions();
				await InvokeBridge(BRIDGE_METHOD.appReportCloseReady, { allowClose: true });
				return true;
			}

			this.ResetPaneLayout();
			await this.CreateNewTab();
			return true;
		}

		// ペインが空になり、かつ他のペインが残っているときだけ、そのペインを畳む。どちらか一方が欠けても畳まない
		if (PANE.tabIds.length === 0 && this.PANES.size > 1) {
			// 畳んだあとに前面にする隣のペイン。無ければ undefined
			const ADJACENT_PANE_ID = FindAdjacentPaneId(this.paneLayout, paneId);
			this.paneLayout        = RemovePane(this.paneLayout, paneId) ?? CreatePaneLayout(ADJACENT_PANE_ID ?? AppController.INITIAL_PANE_ID);
			this.PANES.delete(paneId);
			this.activePaneId = ADJACENT_PANE_ID ?? ListPaneIds(this.paneLayout)[0];
		} else {
			// ペインが残るときは、閉じたタブを履歴から除く。選択中だったなら直前に選んでいたタブ、無ければ1つ左へ移す
			this.SelectTabAfterRemoval(PANE, tabId, CLOSED_INDEX);
		}

		// 前面ペイン。畳んだ直後に ID が無いときは undefined
		const ACTIVE_PANE = this.PANES.get(this.activePaneId);
		this.activeTabId  = ACTIVE_PANE?.activeTabId ?? this.tabs[0].tabId;
		this.MountActiveEditor();
		this.RefreshStatusBar();
		void this.UpdateWindowTitle();

		return true;
	}

	/**
	 * ペインの並びから外したタブを選択履歴からも除き、それが選択中だったときは次に前面にするタブへ移す
	 * 次のタブは直前に選んでいたタブとし、履歴に残るタブが無ければ外したタブの1つ左とする。並びからは呼び出し側が先に外しておく
	 * @param pane - タブを外したペイン。activeTabId と recentTabIds を書き換える
	 * @param removedTabId - 外したタブ ID
	 * @param removedIndex - 外す前の並びでの位置。単位は添字
	 */
	private SelectTabAfterRemoval(pane: PaneRuntime, removedTabId: string, removedIndex: number): void {
		pane.recentTabIds = pane.recentTabIds.filter((tabId) => tabId !== removedTabId);
		// 外したタブが選択中でなければ、選択はそのままにする
		if (pane.activeTabId !== removedTabId) return;

		pane.activeTabId = PickTabAfterRemoval(pane.tabIds, pane.recentTabIds, removedIndex);
		// 次のタブを選べたときだけ、直近の選択として履歴へ積む。残るタブが無ければ null のまま
		if (pane.activeTabId) pane.recentTabIds = RecordTabFocus(pane.recentTabIds, pane.activeTabId);
	}

	/**
	 * アクティブタブを保存する
	 * @returns 保存成功時 true
	 */
	public async SaveActiveTab(): Promise<boolean> {
		// 選択中のタブが無いときは保存しない
		if (!this.activeTabId) {
			return false;
		}

		return this.SaveTab(this.activeTabId);
	}

	/**
	 * 名前を付けて保存する
	 * @returns 保存成功時 true
	 */
	public async SaveAsActiveTab(): Promise<boolean> {
		// 保存するタブ。無ければ null
		const TAB = this.GetActiveTab();
		// タブが無いときはダイアログを出さない
		if (!TAB) {
			return false;
		}

		this.PersistActiveEditorState();

		try {
			// 保存ダイアログの結果。キャンセル時は filePath が無い
			const DIALOG_RESULT = await InvokeBridge<{ canceled: boolean; filePath?: string }>(BRIDGE_METHOD.fileSaveAsDialog, {
				// 既定の保存先。未保存タブはパスを渡さない
				filePath: TAB.filePath ?? undefined
			});

			// パスを選ばなかったときは書かない
			if (DIALOG_RESULT.canceled || !DIALOG_RESULT.filePath) {
				return false;
			}

			// 文字コードと改行の選択。閉じたときは null
			const OPTIONS = await ShowSaveAsOptionsDialog({
				// ダイアログの初期文字コード
				defaultEncoding: TAB.encoding,
				// ダイアログの初期改行
				defaultEol: TAB.eol
			});

			// 文字コードか改行を選ばなかったときは書かない
			if (!OPTIONS) {
				return false;
			}

			// エディタ上の LF 本文
			const TEXT      = TAB.editorState.doc.toString();
			// 選んだ改行へ戻した、ディスクへ書く本文
			const DISK_TEXT = NormalizeEol(TEXT, OPTIONS.eol);
			return this.WriteTab(TAB.tabId, DIALOG_RESULT.filePath, DISK_TEXT, OPTIONS.encoding, OPTIONS.eol, CreateUniformLineEols(TEXT, OPTIONS.eol));
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
			return false;
		}
	}

	/**
	 * アクティブタブを HTML または PDF へエクスポートする
	 * @param kind - 出力種別
	 */
	private async ExportActiveTab(kind: 'html' | 'pdf'): Promise<void> {
		// 書き出すタブ。無ければ null
		const TAB = this.GetActiveTab();
		// タブが無いときはダイアログを出さない
		if (!TAB) {
			ShowToast('エクスポートするタブがありません。');
			return;
		}

		// 準備中の通知。0 は自動で消さない。finally で閉じる
		const PREPARING = ShowToast('エクスポートを準備しています', 0);
		try {
			// HTML と、PDF のときにコピーする画像。タブが途中で消えたときは null
			const PREPARED = await this.BuildActiveExportHtml(kind === 'html' ? 'inline' : 'file');
			// HTML を作れなかったときは保存ダイアログを出さない
			if (!PREPARED) {
				return;
			}

			// 保存先ダイアログの結果。キャンセル時は filePath が無い
			const DIALOG_RESULT = await InvokeBridge<{ canceled: boolean; filePath?: string }>(BRIDGE_METHOD.fileExportDialog, {
				// html か pdf
				kind,
				// 拡張子を付けた提案名。使えない文字はアンダースコア
				suggestedName: SuggestedExportFileName(TAB, kind),
				// 既定ディレクトリの手がかり。未保存は渡さない
				filePath: TAB.filePath ?? undefined
			});
			// 保存先を選ばなかったときはファイルを書かない
			if (DIALOG_RESULT.canceled || !DIALOG_RESULT.filePath) {
				return;
			}

			// HTML は UTF-8 ファイルとして書く。PDF は印刷経路へ回す
			if (kind === 'html') {
				// 書き込み結果。失敗時は message がある
				const SAVED = await InvokeBridge<{ success: boolean; message?: string }>(BRIDGE_METHOD.fileWriteUtf8, {
					// ダイアログで選んだパス
					filePath: DIALOG_RESULT.filePath,
					// 画像を Data URL にした HTML
					text: PREPARED.html
				});
				// 書けなかったときは理由を例外にして catch で出す。理由が無ければ固定文
				if (!SAVED.success) {
					throw new Error(SAVED.message ?? 'HTML の保存に失敗しました。');
				}

				ShowToast('HTML を保存しました。');
				return;
			}

			// PDF 化の結果。失敗時は message がある
			const PRINTED = await InvokeBridge<{ success: boolean; message?: string }>(BRIDGE_METHOD.exportPrintToPdf, {
				// 画像を相対パスにした HTML
				html: PREPARED.html,
				// ダイアログで選んだ PDF のパス
				filePath: DIALOG_RESULT.filePath,
				// 一時フォルダへコピーする画像。無ければ空配列
				media: PREPARED.media
			});
			// PDF を書けなかったときは理由を例外にする。理由が無ければ固定文
			if (!PRINTED.success) {
				throw new Error(PRINTED.message ?? 'PDF の出力に失敗しました。');
			}

			ShowToast('PDF を保存しました。');
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
		} finally {
			PREPARING.Dismiss();
		}
	}

	/**
	 * アクティブタブを印刷する
	 */
	private async PrintActiveTab(): Promise<void> {
		// 印刷するタブが無いときは準備を始めない
		if (!this.GetActiveTab()) {
			ShowToast('印刷するタブがありません。');
			return;
		}

		// 準備中の通知。0 は自動で消さない。finally で閉じる
		const PREPARING = ShowToast('印刷を準備しています', 0);
		try {
			// 印刷用 HTML と画像。タブが途中で消えたときは null
			const PREPARED = await this.BuildActiveExportHtml('file');
			// HTML を作れなかったときは印刷 UI を出さない
			if (!PREPARED) {
				return;
			}

			// 印刷 UI を出せたか。失敗時は message がある
			const PRINTED = await InvokeBridge<{ success: boolean; message?: string }>(BRIDGE_METHOD.exportShowPrintUi, {
				// 画像を相対パスにした HTML
				html: PREPARED.html,
				// 一時フォルダへコピーする画像。無ければ空配列
				media: PREPARED.media
			});
			// 印刷 UI を出せなかったときは理由を例外にする。理由が無ければ固定文
			if (!PRINTED.success) {
				throw new Error(PRINTED.message ?? '印刷ダイアログを表示できませんでした。');
			}
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
		} finally {
			PREPARING.Dismiss();
		}
	}

	/**
	 * アクティブタブ本文から書き出し HTML を生成する
	 * HTML ファイルは画像を Data URL にし、PDF と印刷は一時フォルダの相対パスにする
	 * @param imageMode - inline は Data URL、file は media 相対パス
	 * @returns HTML と、file のときにコピーする画像。対象タブが無いときは null
	 */
	private async BuildActiveExportHtml(imageMode: 'inline' | 'file'): Promise<{ html: string; media: ExportMediaFile[] } | null> {
		this.PersistActiveEditorState();
		// 書き出すタブ。無ければ null を返す
		const TAB = this.GetActiveTab();
		// タブが無いときは HTML を作らない
		if (!TAB) {
			return null;
		}

		// 有効で、エラーがなく、本文があるスニペットの CSS
		const SNIPPETS = this.cssSnippets.snippets.filter((snippet) => snippet.enabled && !snippet.error && snippet.cssText).map((snippet) => snippet.cssText);
		// file モードで増やす画像。inline のときは空のまま
		const MEDIA    = [] as ExportMediaFile[];

		// 書き出す HTML。画像の解決方法は imageMode で分ける
		const HTML = await RenderExportHtml({
			// エディタ上の本文
			markdown: TAB.editorState.doc.toString(),
			// 文書タイトル。空なら無題
			title: TAB.title || '無題',
			// 画像解決の基準パス。未保存は null
			filePath: TAB.filePath,
			// 明暗の確定値。system は OS の配色
			theme: ResolveExportTheme(this.settings.theme),
			// 本文フォント
			editorFontFamily: this.settings.editorFontFamily,
			// 本文フォントサイズ。単位は CSS ピクセル
			editorFontSize: this.settings.editorFontSize,
			// コード用フォント
			codeFontFamily: this.settings.codeFontFamily,
			// 画像の枠
			imageBorder: this.settings.imageBorder,
			// 番号付きリストの採番ルール。エディタと同じラベルを書き出す
			listNumbering: this.settings.listNumbering,
			// 有効なスニペット CSS。無ければ空配列
			snippetsCss: SNIPPETS,
			// 無効なルールも含む装飾
			customDecorations: this.rawCustomDecorations,
			// リモート画像を読むか
			loadRemoteImages: this.settings.loadRemoteImages,
			// 書き出し側のアウトライン
			outline: this.settings.export.outline,
			// file のときは印刷用の画像解決、inline のときは Data URL 解決
			ResolveImage: imageMode === 'file' ? (request) => this.ResolvePrintImage(request, MEDIA) : (request) => this.ResolveExportImage(request)
		});
		// 書き出した HTML と、file のときにコピーする画像。inline では media は空
		return { html: HTML, media: MEDIA };
	}

	/**
	 * エクスポート用に画像を Data URL へ解決する
	 * @param request - 画像要求
	 * @returns 画像の Data URL。未解決のときは null
	 */
	private async ResolveExportImage(request: ExportImageRequest): Promise<string | null> {
		// リモート URL は、読み込みを許すか data URL のときだけそのまま使う。それ以外は未解決
		if (request.kind === 'url') {
			return this.settings.loadRemoteImages || request.raw.startsWith('data:') ? request.raw : null;
		}

		try {
			// Data URL 化の結果。失敗時は dataUrl が無い
			const RESULT = await InvokeBridge<{ ok: boolean; dataUrl?: string }>(BRIDGE_METHOD.fileReadImageAsDataUrl, {
				// ファイルパス。埋め込みのときは渡さない
				path: request.embed ? undefined : request.raw,
				// 埋め込み画像。パス参照のときは渡さない
				embed: request.embed ? request.raw : undefined,
				// 解決の基準になる文書パス。無ければ渡さない
				documentPath: request.documentPath ?? undefined
			});
			return RESULT.ok && RESULT.dataUrl ? RESULT.dataUrl : null;
		} catch {
			return null;
		}
	}

	/**
	 * PDF と印刷用に画像の絶対パスを解決し、一時フォルダの相対パスを返す
	 * バイトは読まない。同じパスは 1 枚にまとめる
	 * @param request - 画像要求
	 * @param media - ここまでに解決した画像。新しい画像はここへ加える
	 * @returns `media/1.png` の形。未解決のときは null
	 */
	private async ResolvePrintImage(request: ExportImageRequest, media: ExportMediaFile[]): Promise<string | null> {
		// リモート URL は、読み込みを許すか data URL のときだけそのまま使う。それ以外は未解決
		if (request.kind === 'url') {
			return this.settings.loadRemoteImages || request.raw.startsWith('data:') ? request.raw : null;
		}

		try {
			// 絶対パスへ解決した結果。失敗時は resolvedPath が無い
			const RESULT = await InvokeBridge<{ ok: boolean; resolvedPath?: string }>(BRIDGE_METHOD.fileResolveLocalImage, {
				// ファイルパス。埋め込みのときは渡さない
				path: request.embed ? undefined : request.raw,
				// 埋め込み画像。パス参照のときは渡さない
				embed: request.embed ? request.raw : undefined,
				// 解決の基準になる文書パス。無ければ渡さない
				documentPath: request.documentPath ?? undefined
			});
			// 解決できない、またはパスが空のときは画像を足さない。どちらか一方でも未解決
			if (!RESULT.ok || !RESULT.resolvedPath) {
				return null;
			}

			return RememberExportMedia(media, RESULT.resolvedPath);
		} catch {
			return null;
		}
	}

	/**
	 * 指定タブを保存する
	 * @param tabId - タブ ID
	 * @returns 保存成功時 true
	 */
	private async SaveTab(tabId: string): Promise<boolean> {
		// 保存するタブ。ID が無ければ undefined
		const TAB = this.tabs.find((entry) => entry.tabId === tabId);
		// タブが無いときは書かない
		if (!TAB) {
			return false;
		}

		// 前面のタブは、画面の最新本文を先にタブへ戻す
		if (this.activeTabId === tabId) {
			this.PersistActiveEditorState();
		}

		// パスが無い未保存タブは、名前を付けて保存へ回す
		if (!TAB.filePath) {
			return this.SaveAsActiveTab();
		}

		// エディタ上の LF 本文
		const CM6_TEXT = TAB.editorState.doc.toString();
		// ディスクへ書く本文。改行の扱いが決まるまで未代入
		let diskText: string;
		// 保存後にタブへ残す行末。混在を維持するときは今のマップ
		let nextLineEols = TAB.lineEols;
		// 保存後の主要な改行。統一したときだけ選んだ種別に変わる
		let nextEol      = TAB.eol;
		// 保存後も改行が混在するか。統一したら false
		let nextMixed    = TAB.eolMixed;

		// 改行が混在しているときだけ、統一するか維持するかを尋ねる
		if (TAB.eolMixed) {
			// 統一する改行か、そのままか、キャンセル
			const CHOICE = await ShowEolMixedDialog();
			// キャンセルはディスクへ書かない
			if (CHOICE === 'cancel') {
				return false;
			}

			// crlf か lf を選んだときだけ、文書全体をその改行へ揃える
			if (CHOICE === 'crlf' || CHOICE === 'lf') {
				diskText     = NormalizeEol(CM6_TEXT, CHOICE);
				nextLineEols = CreateUniformLineEols(CM6_TEXT, CHOICE);
				nextEol      = CHOICE;
				nextMixed    = false;
			} else {
				// そのまま保存: 行ごとの元改行を復元する
				diskText = ReconstructWithLineEols(CM6_TEXT, TAB.lineEols, TAB.eol);
			}
		} else {
			// 非混在: CM6 の LF をドキュメントの改行種別に復元
			diskText     = NormalizeEol(CM6_TEXT, TAB.eol);
			nextLineEols = CreateUniformLineEols(CM6_TEXT, TAB.eol);
		}

		return this.WriteTab(tabId, TAB.filePath, diskText, TAB.encoding, nextEol, nextLineEols, nextMixed);
	}

	/**
	 * ファイル書き込みを実行する
	 * @param tabId - タブ ID
	 * @param filePath - 保存先
	 * @param diskText - ディスクへ書くテキスト（改行済み）
	 * @param encoding - 文字コード
	 * @param eol - 主要改行
	 * @param lineEols - 行末マップ
	 * @param eolMixed - 混在フラグ
	 * @returns 成功時 true
	 */
	private async WriteTab(tabId: string, filePath: string, diskText: string, encoding: EncodingKind, eol: EolKind, lineEols: Array<EolKind | null>, eolMixed?: boolean): Promise<boolean> {
		// 書き込むタブ。閉じられた直後は undefined
		const TAB = this.tabs.find((entry) => entry.tabId === tabId);
		// タブが無いときはディスクへ書かない
		if (!TAB) {
			return false;
		}

		try {
			// 改行は diskText に既に反映済み。C# 側で再統一しない
			const RESULT = await InvokeBridge<SaveFileResult>(BRIDGE_METHOD.fileSave, {
				// 書き込み先
				filePath,
				// 改行を戻した本文
				text: diskText,
				// 保存に使う文字コード
				encoding
			});

			// ディスクへ書けなかったときはタブの保存状態を変えない
			if (!RESULT.success) {
				return false;
			}

			// 書いた本文の行と改行
			const SPLIT    = SplitPreservingEol(diskText);
			// エディタへ戻す LF 本文
			const CM6_TEXT = ToCm6Text(SPLIT.lines, SPLIT.eols);
			TAB.filePath   = RESULT.filePath;
			TAB.title      = BuildTabTitle(RESULT.filePath);
			TAB.encoding   = RESULT.encoding;
			TAB.eol        = eolMixed === undefined ? RESULT.primaryEol : eol;
			TAB.eolMixed   = eolMixed === undefined ? RESULT.eolMixed : eolMixed;
			TAB.lineEols   = lineEols.length > 0 ? lineEols : SPLIT.eols;
			TAB.savedText  = CM6_TEXT;
			TAB.dirty      = false;

			this.EDITOR_VIEWS.forEach((view, paneId) => {
				// このタブを前面にしていないペインは本文を差し替えない
				if (this.PANES.get(paneId)?.activeTabId !== tabId) return;
				// 画面の本文が保存結果と違うときだけ置き換える。同じなら選択を崩さない
				if (view.state.doc.toString() !== CM6_TEXT) ReplaceEditorText(view, CM6_TEXT);
				this.ApplyDocumentContextToEditor(view, RESULT.filePath);
			});
			this.PersistActiveEditorState();

			this.RenderTabBar();
			this.RefreshStatusBar();
			void this.UpdateWindowTitle();
			await InvokeBridge(BRIDGE_METHOD.recentAdd, { filePath: RESULT.filePath });
			return true;
		} catch (error) {
			this.RefreshStatusBar();
			ShowErrorMessage(this.FormatError(error));
			return false;
		}
	}

	// ----------------------------------------------
	// セッションと終了
	// ----------------------------------------------

	/**
	 * ウィンドウクローズ確認を処理する
	 */
	private async HandleQueryClose(): Promise<void> {
		this.PersistActiveEditorState();

		// 未保存のタブ。0 件なら確認せず閉じる
		const DIRTY_TABS = this.tabs.filter((tab) => tab.dirty);

		for (const TAB of DIRTY_TABS) {
			// 保存、破棄、キャンセルのいずれか
			const CHOICE = await ShowCloseConfirmDialog(TAB.title);
			// キャンセルはウィンドウを閉じない
			if (CHOICE === 'cancel') {
				await InvokeBridge(BRIDGE_METHOD.appReportCloseReady, { allowClose: false });
				return;
			}

			// 保存を選んだときだけディスクへ書く。失敗したら閉じない
			if (CHOICE === 'save') {
				// 保存できたか。false なら終了を止める
				const SAVED = await this.SaveTab(TAB.tabId);
				// 保存できなければウィンドウを閉じない
				if (!SAVED) {
					await InvokeBridge(BRIDGE_METHOD.appReportCloseReady, { allowClose: false });
					return;
				}
			}
		}

		await this.PersistSession();
		await this.FlushNoteViewPositions();
		await InvokeBridge(BRIDGE_METHOD.appReportCloseReady, { allowClose: true });
	}

	/** 主ウィンドウの保存可能なタブ・ペイン状態を session.json へ保存する */
	private async PersistSession(): Promise<void> {
		// セッションを保存する側でなければ、他ウィンドウの session.json を上書きしない
		if (!this.isSessionOwner) return;
		this.PersistActiveEditorState();
		// 保存するセッション。スナップショットを作れないときは空のセッション
		const SNAPSHOT = CreateSessionSnapshot({
			// パスを持つタブだけ。未保存の filePath は null
			tabs: this.tabs.map((tab) => ({ tabId: tab.tabId, filePath: tab.filePath })),
			// ペインごとのタブ並びと表示モード
			panes: [...this.PANES.values()].map((pane) => ({
				// レイアウト上のペイン ID
				paneId: pane.paneId,
				// 左から並べたタブ ID
				tabIds: pane.tabIds,
				// 選択中のタブ。タブが無いときは null
				activeTabId: pane.activeTabId,
				// タブ ID から表示モード。未記録はタブか設定の既定
				viewModes: Object.fromEntries(pane.tabIds.map((tabId) => [tabId, pane.viewModes.get(tabId) ?? this.tabs.find((tab) => tab.tabId === tabId)?.viewMode ?? this.settings.defaultViewMode]))
			})),
			// 分割の木
			paneLayout: this.paneLayout,
			// 前面のペイン
			activePaneId: this.activePaneId
		}) ?? {
			// 空セッションの形式番号
			schemaVersion: SESSION_SCHEMA_VERSION,
			// タブは持たない
			tabs: [],
			// ペインは持たない
			panes: [],
			// 初期の単一ペイン
			paneLayout: CreatePaneLayout(AppController.INITIAL_PANE_ID),
			// 初期ペインを前面にする
			activePaneId: AppController.INITIAL_PANE_ID
		};

		try {
			// 保存結果。失敗時は message がある
			const RESULT = await InvokeBridge<{ success: boolean; message?: string }>(BRIDGE_METHOD.sessionSave, SNAPSHOT as unknown as Record<string, unknown>);
			// 保存できなくても終了は止めず、警告だけ残す
			if (!RESULT.success) void WriteLog('WARN', RESULT.message ?? 'Session save failed.');
		} catch (error) {
			void WriteLog('WARN', `Session save failed: ${this.FormatError(error)}`);
		}
	}

	// ----------------------------------------------
	// キーボードと外部変更
	// ----------------------------------------------

	/**
	 * グローバルキーダウンを処理する
	 * @param event - キーイベント
	 */
	private async HandleGlobalKeydown(event: KeyboardEvent): Promise<void> {
		// ダイアログ表示中はショートカットを奪わない
		if (this.IsModalDialogOpen()) {
			return;
		}

		// Escape であり、エディタがあり、かつ開いている検索パネルを閉じられたときだけキーを消費する。どれか一つが欠けても次のショートカットへ進む
		if (event.key === 'Escape' && this.editorView && CloseOpenSearchPanel(this.editorView)) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}

		// 設定のショートカット。未設定のキーは各分岐の既定へ落とす
		const KEYBINDINGS = this.settings.keybindings;
		// 上下分割のショートカット
		if (MatchesShortcut(event, KEYBINDINGS?.splitHorizontal ?? 'Ctrl+Shift+-')) {
			event.preventDefault();
			this.SplitActiveView('horizontal');
			return;
		}

		// 左右分割のショートカット
		if (MatchesShortcut(event, KEYBINDINGS?.splitVertical ?? 'Ctrl+Shift+\\')) {
			event.preventDefault();
			this.SplitActiveView('vertical');
			return;
		}

		// 分割を畳むショートカット
		if (MatchesShortcut(event, KEYBINDINGS?.unsplit ?? 'Ctrl+Shift+U')) {
			event.preventDefault();
			this.UnsplitActiveView();
			return;
		}

		// 表示倍率のキーは、ここで処理済みなら他のショートカットへ渡さない
		if (HandleUiZoomKeydown(event)) {
			return;
		}

		// 保存のショートカット
		if (MatchesShortcut(event, KEYBINDINGS.save)) {
			event.preventDefault();
			await this.SaveActiveTab();
			return;
		}

		// 名前を付けて保存のショートカット
		if (MatchesShortcut(event, KEYBINDINGS.saveAs)) {
			event.preventDefault();
			await this.SaveAsActiveTab();
			return;
		}

		// HTML 書き出しのショートカット
		if (MatchesShortcut(event, KEYBINDINGS.exportHtml ?? 'Ctrl+Shift+H')) {
			event.preventDefault();
			await this.ExportActiveTab('html');
			return;
		}

		// PDF 書き出しのショートカット
		if (MatchesShortcut(event, KEYBINDINGS.exportPdf ?? 'Ctrl+Shift+P')) {
			event.preventDefault();
			await this.ExportActiveTab('pdf');
			return;
		}

		// 印刷のショートカット
		if (MatchesShortcut(event, KEYBINDINGS.print ?? 'Ctrl+P')) {
			event.preventDefault();
			await this.PrintActiveTab();
			return;
		}

		// 書式なし貼り付けのショートカット
		if (MatchesShortcut(event, KEYBINDINGS.pastePlain ?? 'Ctrl+Shift+V')) {
			// キーの送り先。テキストノードのときは Element ではない
			const TARGET = event.target;
			// 表、検索、ダイアログ、設定のどれかの中では、エディタの書式なし貼り付けに奪わない
			if (TARGET instanceof Element && (TARGET.closest('.cm-md-table') || TARGET.closest('.cm-search') || TARGET.closest('.tms-mde-dialog-backdrop') || TARGET.closest('.tms-mde-settings-backdrop'))) {
				return;
			}

			event.preventDefault();
			this.suppressSmartPaste = true;
			// 編集できるエディタがあるときだけ本文へ貼る。読み取り専用か未マウントでは貼らない
			if (this.editorView && !this.editorView.state.readOnly) {
				await this.PasteIntoEditor(this.editorView, 'plain');
			}

			window.setTimeout(() => {
				this.suppressSmartPaste = false;
			}, 0);
			return;
		}

		// 現在の日付を入れるショートカット
		if (MatchesShortcut(event, KEYBINDINGS.insertDate ?? DEFAULT_SETTINGS.keybindings.insertDate)) {
			event.preventDefault();
			event.stopPropagation();
			this.InsertCurrentDateTime(event.target, this.settings.insertDateFormat || DEFAULT_SETTINGS.insertDateFormat);
			return;
		}

		// 現在の時刻を入れるショートカット
		if (MatchesShortcut(event, KEYBINDINGS.insertTime ?? DEFAULT_SETTINGS.keybindings.insertTime)) {
			event.preventDefault();
			event.stopPropagation();
			this.InsertCurrentDateTime(event.target, this.settings.insertTimeFormat || DEFAULT_SETTINGS.insertTimeFormat);
			return;
		}

		// ファイルを開くショートカット
		if (MatchesShortcut(event, KEYBINDINGS.openFile)) {
			event.preventDefault();
			await this.OpenFileDialog();
			return;
		}

		// 新規タブのショートカット
		if (MatchesShortcut(event, KEYBINDINGS.newFile)) {
			event.preventDefault();
			await this.CreateNewTab();
			return;
		}

		// タブを閉じるショートカット
		if (MatchesShortcut(event, KEYBINDINGS.closeTab)) {
			event.preventDefault();
			// 選択中のタブがあるときだけ閉じる
			if (this.activeTabId) {
				await this.CloseTab(this.activeTabId);
			}
			return;
		}

		// 次のタブへ移るショートカット
		if (MatchesShortcut(event, KEYBINDINGS.nextTab)) {
			event.preventDefault();
			this.SwitchTab(1);
			return;
		}

		// 前のタブへ移るショートカット
		if (MatchesShortcut(event, KEYBINDINGS.prevTab)) {
			event.preventDefault();
			this.SwitchTab(-1);
			return;
		}

		// 検索パネルを開くショートカット
		if (MatchesShortcut(event, KEYBINDINGS.find)) {
			event.preventDefault();
			event.stopPropagation();
			this.OpenActiveSearchPanel('find');
			return;
		}

		// 置換パネルを開くショートカット
		if (MatchesShortcut(event, KEYBINDINGS.replace)) {
			event.preventDefault();
			event.stopPropagation();
			this.OpenActiveSearchPanel('replace');
			return;
		}

		// 前の検索一致へ移るショートカット
		if (MatchesShortcut(event, KEYBINDINGS.findPrev)) {
			event.preventDefault();
			event.stopPropagation();
			// 検索できるエディタがあるときだけ前へ移る
			if (this.editorView) {
				MoveToSearchMatch(this.editorView, 'previous');
			}
			return;
		}

		// 次の検索一致へ移るショートカット
		if (MatchesShortcut(event, KEYBINDINGS.findNext)) {
			event.preventDefault();
			event.stopPropagation();
			// 検索できるエディタがあるときだけ次へ移る
			if (this.editorView) {
				MoveToSearchMatch(this.editorView, 'next');
			}
			return;
		}

		// 表示モード切替の割り当て。未設定なら一致しない
		const TOGGLE_VIEW_MODE_SHORTCUT = this.settings.keybindings.toggleViewMode;
		// ライブプレビューとソースを切り替えるショートカット
		if (MatchesShortcut(event, TOGGLE_VIEW_MODE_SHORTCUT)) {
			event.preventDefault();
			this.ToggleActiveTabViewMode();
			return;
		}

		// アウトライン表示を切り替えるショートカット
		if (MatchesShortcut(event, KEYBINDINGS.toggleOutline ?? 'Ctrl+Shift+O')) {
			event.preventDefault();
			this.ToggleOutline();
			return;
		}
	}

	/**
	 * 押した時点の日時を書式どおりに並べ、キーを受けた入力欄の選択範囲へ入れる
	 * 本文のエディタ、表のセル、検索欄などに入れる。読み取り専用の欄と、入力欄以外が受けたキーでは何もしない
	 * @param target - キーイベントの送り先。フォーカスしている要素
	 * @param format - 日付か時刻の書式。記号は `FormatDateTime` に従う
	 */
	private InsertCurrentDateTime(target: EventTarget | null, format: string): void {
		// 入れる文字列。押した時点のローカル日時で作る
		const TEXT = FormatDateTime(new Date(), format);
		// 書式から何も出ないときは、どの欄も変えない
		if (TEXT === '') {
			return;
		}

		// キーを受けた本文のエディタ。本文以外の欄がキーを受けたときは undefined
		const VIEW = [...this.EDITOR_VIEWS.values()].find((view) => view.contentDOM === target);
		// 本文のエディタがキーを受けた。読み取り専用のときは入れない
		if (VIEW) {
			// 読み取り専用の本文は変えない
			if (VIEW.state.readOnly) {
				return;
			}

			VIEW.dispatch({ ...VIEW.state.replaceSelection(TEXT), scrollIntoView: true, userEvent: 'input' });
			return;
		}

		// 本文以外の入力欄（表のセル、検索欄など）がキーを受けた。ブラウザの入力として入れ、欄の input イベントで本文へ書き戻させる
		if (target instanceof HTMLElement && this.IsEditableTextField(target)) {
			target.ownerDocument.execCommand('insertText', false, TEXT);
		}
	}

	/**
	 * 本文のエディタ以外で、文字を入れられる欄かを返す
	 * 文字の input、textarea、編集中の contenteditable（表のセル）を対象にし、読み取り専用と無効の欄は除く
	 * @param element - 判定する要素
	 * @returns 文字を入れられる欄なら true
	 */
	private IsEditableTextField(element: HTMLElement): boolean {
		// 複数行の入力欄。読み取り専用か無効のときは入れない
		if (element instanceof HTMLTextAreaElement) {
			return !element.readOnly && !element.disabled;
		}

		// 1 行の入力欄。文字を打てる種類だけを対象にし、チェックボックスや数値の欄は除く
		if (element instanceof HTMLInputElement) {
			return ['text', 'search', 'url', 'email', 'tel'].includes(element.type) && !element.readOnly && !element.disabled;
		}

		// 本文のエディタ自身（cm-content）を除いた contenteditable。表のセルは編集中だけ true になる
		return element.isContentEditable && !element.classList.contains('cm-content');
	}

	/**
	 * 外部変更された保存済みファイルを通知または再読込する
	 * @param filePath - 変更されたファイルパス
	 * @param kind - 変更の種類（変更、削除、名前の変更）
	 */
	private async HandleExternalFileChanged(filePath: string, kind: 'changed' | 'deleted' | 'renamed'): Promise<void> {
		// 同じパスを開いているタブ。大文字小文字は区別しない。無ければ undefined
		const TAB = this.tabs.find((entry) => entry.filePath?.toLowerCase() === filePath.toLowerCase());
		// このウィンドウで開いていないファイルの通知は捨てる
		if (!TAB) return;
		// 削除とリネームは本文を取り込めないので、未保存にして確認だけ出す
		if (kind !== 'changed') {
			TAB.dirty = true;
			this.RenderTabBar();
			this.RefreshStatusBar();
			// トーストに出す操作名。削除以外のこの分岐はリネーム
			const ACTION = kind === 'deleted' ? '削除' : 'リネーム';
			// 無視だけを出す通知。再読込はできない
			ShowActionToast(`外部で${ACTION}されました: ${TAB.title}`, [
				{
					// 通知を閉じ、バッファは未保存のまま残す
					label: '無視',
					/** ディスク側が消えても、現在のバッファは未保存のまま保持する */
					OnClick: () => ShowToast(`現在の編集内容を保持します: ${TAB.title}`)
				}
			]);
			return;
		}
		// 未保存か、外部変更が確認のときだけ再読込を選ばせる。保存済みで自動取り込みならこの分岐に入らない
		if (TAB.dirty || this.settings.externalChangeBehavior === 'confirm') {
			ShowActionToast(`外部で変更されました: ${TAB.title}`, [
				// ディスクの内容でバッファを置き換える項目
				{
					// 再読込を選ぶラベル
					label: '再読込（編集を破棄）',
					/** ユーザーの明示操作時だけ、未保存バッファをディスク内容で置き換える */
					OnClick: () => void this.ReloadExternalFile(TAB)
				},
				// 外部変更を取り込まない項目
				{
					// 編集を続けるラベル
					label: '無視',
					/** 外部変更を取り込まず、編集を継続できる状態を残す */
					OnClick: () => ShowToast(`現在の編集内容を保持します: ${TAB.title}`)
				}
			]);
			return;
		}
		await this.ReloadExternalFile(TAB);
	}

	/**
	 * 外部変更されたファイルを読み直してタブへ反映する
	 * @param tab - 再読込対象タブ
	 */
	private async ReloadExternalFile(tab: TabRuntime): Promise<void> {
		try {
			// パスの無いタブはディスクから読めない
			if (!tab.filePath) return;
			// ディスク上の本文と文字コード。失敗時は catch へ落ちる
			const FILE    = await InvokeBridge<TextFileInfo>(BRIDGE_METHOD.fileOpen, { filePath: tab.filePath });
			// 行本文と行末を分けた結果。空ファイルは行が空
			const SPLIT   = SplitPreservingEol(FILE.text);
			// エディタへ渡す本文。改行の種類は lineEols 側に残す
			const TEXT    = ToCm6Text(SPLIT.lines, SPLIT.eols);
			tab.encoding  = FILE.encoding;
			tab.eol       = FILE.primaryEol;
			tab.eolMixed  = FILE.eolMixed;
			tab.lineEols  = SPLIT.eols;
			tab.savedText = TEXT;
			tab.dirty     = false;
			this.ReplaceTabText(tab, TEXT);
			this.RenderTabBar();
			this.RefreshStatusBar();
			ShowToast(`外部変更を再読込しました: ${tab.title}`);
		} catch (error) {
			ShowToast(`外部変更の再読込に失敗しました: ${this.FormatError(error)}`);
		}
	}

	/**
	 * アクティブエディタの検索・置換パネルを開く
	 * @param mode - パネルモード
	 */
	private OpenActiveSearchPanel(mode: 'find' | 'replace'): void {
		// エディタが無いときは検索パネルを開けない
		if (!this.editorView) {
			return;
		}

		(mode === 'replace' ? OpenReplacePanel : OpenFindPanel)(this.editorView);
	}

	/**
	 * タブを切り替える
	 * @param offset - 移動量
	 */
	private SwitchTab(offset: number): void {
		// 前面ペイン。レイアウトとずれていれば undefined
		const PANE = this.PANES.get(this.activePaneId);
		// 選択中タブが無いか、タブが1枚以下なら循環先が無い。どちらか一方でも切り替えない
		if (!PANE?.activeTabId || PANE.tabIds.length <= 1) {
			return;
		}

		// 選択中タブの位置。見つからなければ -1
		const CURRENT_INDEX = PANE.tabIds.indexOf(PANE.activeTabId);
		// 循環させた移動先。単位は tabIds の添字
		const NEXT_INDEX    = (CURRENT_INDEX + offset + PANE.tabIds.length) % PANE.tabIds.length;
		this.ActivateTab(PANE.tabIds[NEXT_INDEX], PANE.paneId, { recordRecent: true });
	}

	/**
	 * 文字コードメニューを処理する
	 */
	private HandleEncodingMenuClick(): void {
		// 文字コードを変えるタブ。無ければメニューを出さない
		const TAB = this.GetActiveTab();
		// タブが無いときは文字コードを選べない
		if (!TAB) {
			return;
		}

		ShowEncodingMenu(this.STATUS_ELEMENTS.encoding, (encoding) => {
			TAB.encoding = encoding;
			TAB.dirty    = TAB.editorState.doc.toString() !== TAB.savedText || TAB.dirty;
			this.RefreshStatusBar();
			this.RenderTabBar();
		});
	}

	/**
	 * 改行コード変換メニューを処理する
	 */
	private HandleEolMenuClick(): void {
		// 改行を揃えるタブ。無ければメニューを出さない
		const TAB = this.GetActiveTab();
		// タブかエディタのどちらかが欠けても、改行は揃えられない
		if (!TAB || !this.editorView) {
			return;
		}

		ShowEolConvertMenu(this.STATUS_ELEMENTS.eol, (targetEol) => {
			// エディタ上の本文。改行の種類は行末マップ側で揃える
			const CURRENT = this.editorView!.state.doc.toString();
			TAB.eol       = targetEol;
			TAB.eolMixed  = false;
			TAB.lineEols  = CreateUniformLineEols(CURRENT, targetEol);
			TAB.dirty     = true;
			this.ApplyLineEolsToEditor(TAB.lineEols);
			this.PersistActiveEditorState();
			this.RenderTabBar();
			this.RefreshStatusBar();
			void this.UpdateWindowTitle();
		});
	}

	/**
	 * 改行マーカー表示を行単位 EOL マップへ同期する
	 * @param lineEols - 行末マップ
	 */
	private ApplyLineEolsToEditor(lineEols: Array<EolKind | null>): void {
		// 改行マーカーを出さない設定では、行末マップをエディタへ渡さない
		if (!this.settings.showEolMarkers) {
			return;
		}

		// 同期するタブ。未選択なら null
		const TAB_ID = this.activeTabId;
		this.EDITOR_VIEWS.forEach((view, paneId) => {
			// そのペインの前面が別タブなら、このマップは渡さない
			if (this.PANES.get(paneId)?.activeTabId !== TAB_ID) return;
			view.dispatch({
				effects: SET_LINE_EOLS_EFFECT.of(lineEols)
			});
		});
	}

	/** 指定文字コードでアクティブファイルを再読込する */
	private async ReloadActiveFileWithEncoding(): Promise<void> {
		// 読み直すタブ。無ければ案内だけ出す
		const TAB = this.GetActiveTab();
		// 保存済みパスが無いタブは、文字コードを指定して読めない
		if (!TAB?.filePath) {
			ShowToast('保存済みファイルを選択してください。');
			return;
		}
		// 未保存の本文をディスクで上書きしない
		if (TAB.dirty) {
			ShowToast('未保存の変更があるため再読込できません。');
			return;
		}
		// 選ばれた文字コード。キャンセルなら null
		const ENCODING = await ShowReloadEncodingDialog(TAB.encoding);
		// キャンセルされたら読み直さない
		if (!ENCODING) return;
		try {
			// 指定文字コードで読んだ本文。失敗時は catch へ落ちる
			const FILE    = await InvokeBridge<TextFileInfo>(BRIDGE_METHOD.fileOpenWithEncoding, { filePath: TAB.filePath, encoding: ENCODING });
			// 行本文と行末を分けた結果。空ファイルは行が空
			const SPLIT   = SplitPreservingEol(FILE.text);
			// エディタへ渡す本文。改行の種類は lineEols 側に残す
			const TEXT    = ToCm6Text(SPLIT.lines, SPLIT.eols);
			TAB.encoding  = FILE.encoding;
			TAB.eol       = FILE.primaryEol;
			TAB.eolMixed  = FILE.eolMixed;
			TAB.lineEols  = SPLIT.eols;
			TAB.savedText = TEXT;
			TAB.dirty     = false;
			this.ReplaceTabText(TAB, TEXT);
			this.RenderTabBar();
			this.RefreshStatusBar();
			ShowToast(`指定の文字コードで再読込しました: ${FormatEncodingLabel(ENCODING)}`);
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
		}
	}

	// ----------------------------------------------
	// 表示モードと分割
	// ----------------------------------------------

	/**
	 * アクティブタブの表示モードを切り替える
	 */
	private ToggleActiveTabViewMode(): void {
		// 表示を切り替えるタブ。無ければ何もしない
		const TAB  = this.GetActiveTab();
		// 前面ペイン。無ければ何もしない
		const PANE = this.PANES.get(this.activePaneId);
		// タブかペインが無いか、大きいファイルでは表示モードを切り替えない。どれか一つでも欠ければ戻る
		if (!TAB || !PANE || TAB.largeFile) {
			return;
		}

		// このペインの表示。ペイン側が無ければタブの値
		const CURRENT_MODE = PANE.viewModes.get(TAB.tabId) ?? TAB.viewMode;
		// ライブプレビューとソースのもう一方
		const NEXT_MODE    = CURRENT_MODE === 'live-preview' ? 'source' : 'live-preview';
		PANE.viewModes.set(TAB.tabId, NEXT_MODE);
		TAB.viewMode = NEXT_MODE;
		this.ApplyViewModeToEditor(NEXT_MODE);
		this.PersistActiveEditorState();
		this.RefreshStatusBar();
		this.SyncNativeTableMenuState();
	}

	/**
	 * 表示モードをエディタへ反映する
	 * @param viewMode - 表示モード
	 */
	private ApplyViewModeToEditor(viewMode: ViewMode): void {
		// マウント済みエディタが無いときは表示を変えられない
		if (!this.editorView) {
			return;
		}

		this.editorView.dispatch({
			effects: SET_VIEW_MODE_EFFECT.of(viewMode)
		});
	}

	/**
	 * アクティブなドキュメントを2ペインに分割する
	 * @param direction - 分割方向
	 */
	private SplitActiveView(direction: SplitDirection): void {
		// 分割するタブ。無ければ分割しない
		const TAB         = this.GetActiveTab();
		// 分割元のペイン。無ければ分割しない
		const SOURCE_PANE = this.PANES.get(this.activePaneId);
		// タブかペインのどちらかが欠けても分割しない
		if (!TAB || !SOURCE_PANE) {
			return;
		}

		this.PersistActiveEditorState();
		// 新しいペインの ID
		const PANE_ID  = `pane-${crypto.randomUUID()}`;
		// 分割ノードの ID
		const SPLIT_ID = `split-${crypto.randomUUID()}`;
		// 新しいペインへ渡す本文。表示モードは分割元のペイン側を優先する
		const STATE    = this.CreatePaneEditorState(TAB, TAB.editorState.doc.toString(), SOURCE_PANE.viewModes.get(TAB.tabId) ?? TAB.viewMode);
		// 分割先の実行時ペイン。同じタブの本文と表示を持つ
		this.PANES.set(PANE_ID, {
			// 新しいペイン ID
			paneId: PANE_ID,
			// 同じタブだけを載せる
			tabIds: [TAB.tabId],
			// そのタブを選択状態にする
			activeTabId: TAB.tabId,
			// 分割先のエディタ状態
			editorStates: new Map([[TAB.tabId, STATE]]),
			// 分割先の表示モード。ペイン側が無ければタブの値
			viewModes: new Map([[TAB.tabId, SOURCE_PANE.viewModes.get(TAB.tabId) ?? TAB.viewMode]]),
			// 選択履歴。載せたタブから始める
			recentTabIds: [TAB.tabId]
		});
		this.paneLayout   = SplitPane(this.paneLayout, SOURCE_PANE.paneId, PANE_ID, SPLIT_ID, direction);
		this.activePaneId = PANE_ID;
		this.activeTabId  = TAB.tabId;
		this.MountActiveEditor();
	}

	/**
	 * アクティブなドキュメントの分割を解除する
	 */
	private UnsplitActiveView(): void {
		// 畳むペイン。無ければ何もしない
		const SOURCE_PANE = this.PANES.get(this.activePaneId);
		// 前面ペインが無いか、ペインが1枚なら畳む先が無い。どちらか一方でも戻る
		if (!SOURCE_PANE || this.PANES.size <= 1) {
			return;
		}

		this.PersistActiveEditorState();
		// 隣のペイン ID。レイアウト上無ければ null
		const TARGET_PANE_ID = FindAdjacentPaneId(this.paneLayout, SOURCE_PANE.paneId);
		// 隣の実行時ペイン。ID が無ければ null
		const TARGET_PANE    = TARGET_PANE_ID ? this.PANES.get(TARGET_PANE_ID) : null;
		// 隣が無いときは畳まない
		if (!TARGET_PANE) return;

		for (const TAB_ID of SOURCE_PANE.tabIds) {
			// 隣に同じタブが無いときだけ追加する
			if (!TARGET_PANE.tabIds.includes(TAB_ID)) TARGET_PANE.tabIds.push(TAB_ID);
			// 分割元に残っているエディタ状態。無ければ undefined
			const STATE = SOURCE_PANE.editorStates.get(TAB_ID);
			// 状態があるときだけ隣へ写す
			if (STATE) TARGET_PANE.editorStates.set(TAB_ID, STATE);
			// 分割元の表示モード。無ければ undefined
			const VIEW_MODE = SOURCE_PANE.viewModes.get(TAB_ID);
			// 表示モードがあるときだけ隣へ写す
			if (VIEW_MODE) TARGET_PANE.viewModes.set(TAB_ID, VIEW_MODE);
		}

		// 畳むペインの選択履歴を、隣の履歴より新しいものとして後ろへ足す。畳む側の選択中タブが直近になる
		TARGET_PANE.recentTabIds = SOURCE_PANE.recentTabIds.reduce((history, tabId) => RecordTabFocus(history, tabId), TARGET_PANE.recentTabIds);
		TARGET_PANE.activeTabId  = SOURCE_PANE.activeTabId ?? TARGET_PANE.activeTabId;
		this.paneLayout          = RemovePane(this.paneLayout, SOURCE_PANE.paneId) ?? CreatePaneLayout(TARGET_PANE.paneId);
		this.PANES.delete(SOURCE_PANE.paneId);
		this.activePaneId = TARGET_PANE.paneId;
		this.activeTabId  = TARGET_PANE.activeTabId;
		this.MountActiveEditor();
		this.RefreshStatusBar();
	}

	// ----------------------------------------------
	// タブバーとメニュー
	// ----------------------------------------------

	/**
	 * タブバーを描画する
	 */
	private RenderTabBar(): void {
		this.PANES.forEach((pane) => {
			// このペインのタブバー。DOM が無いペインは描き直さない
			const TAB_BAR = this.EDITOR_HOST_ELEMENT.querySelector<HTMLElement>(`.tms-mde-pane-tab-bar[data-pane-id="${pane.paneId}"]`);
			// タブバー要素が無いペインは描画を飛ばす
			if (!TAB_BAR) return;
			// 描き直す前の横スクロール位置。単位は px。描画後に戻す
			const SCROLL_LEFT = TAB_BAR.scrollLeft;
			TAB_BAR.innerHTML = '';
			pane.tabIds.forEach((tabId) => {
				// 並び順に対応するタブ。閉じ済みなら undefined
				const TAB = this.tabs.find((entry) => entry.tabId === tabId);
				// タブが残っているときだけ要素を足す
				if (TAB) this.RenderPaneTab(TAB_BAR, pane, TAB);
			});
			TAB_BAR.scrollLeft = SCROLL_LEFT;
			// 選択中タブの要素。選択が無ければ null
			const ACTIVE_TAB   = TAB_BAR.querySelector<HTMLElement>('.tms-mde-tab.is-active');
			// 選択中タブがあるときだけ、バー内へ収まる位置まで横スクロールする
			if (ACTIVE_TAB) RevealElementInHorizontalScroller(TAB_BAR, ACTIVE_TAB);
		});
	}

	/**
	 * ペインのタブを1件描画する
	 * @param tabBar - タブを足すバー
	 * @param pane - そのタブが属するペイン
	 * @param tab - 描画するタブ
	 */
	private RenderPaneTab(tabBar: HTMLElement, pane: PaneRuntime, tab: TabRuntime): void {
		// このペインで選択中のタブか
		const ACTIVE      = tab.tabId === pane.activeTabId;
		// ドラッグできるタブ要素。選択中なら active クラスの初期値を渡す
		const TAB_ELEMENT = CreateDraggableTabElement(document, ACTIVE);

		TAB_ELEMENT.className      = `tms-mde-tab${ACTIVE ? ' is-active' : ''}${tab.dirty ? ' is-dirty' : ''}`;
		TAB_ELEMENT.dataset.tabId  = tab.tabId;
		TAB_ELEMENT.dataset.paneId = pane.paneId;
		TAB_ELEMENT.title          = tab.filePath ?? tab.title;

		// タブに出す題名
		const TITLE       = document.createElement('span');
		TITLE.className   = 'tms-mde-tab-title';
		TITLE.textContent = tab.title;
		TAB_ELEMENT.appendChild(TITLE);

		// 未保存のときだけ丸印を足す
		if (tab.dirty) {
			// 未保存を示す丸印
			const DOT       = document.createElement('span');
			DOT.className   = 'tms-mde-tab-dot';
			DOT.textContent = '●';
			TAB_ELEMENT.appendChild(DOT);
		}

		// 閉じる印。クリックと中クリックでタブを閉じる
		const CLOSE     = document.createElement('span');
		CLOSE.className = 'tms-mde-tab-close';
		CLOSE.setAttribute('aria-label', '閉じる');
		CLOSE.textContent = '×';
		TAB_ELEMENT.appendChild(CLOSE);

		// タブのクリックで、閉じる印なら閉じ、それ以外ならそのペインで開く
		TAB_ELEMENT.addEventListener('click', (event) => {
			// クリックした要素
			const TARGET = event.target as HTMLElement;
			// 閉じる印のときはタブを切り替えず、そのペインから閉じる
			if (TARGET.classList.contains('tms-mde-tab-close')) {
				void this.CloseTab(tab.tabId, pane.paneId);
				return;
			}

			this.ActivateTab(tab.tabId, pane.paneId, { recordRecent: true });
		});

		// 中クリックで、そのペインのタブを閉じる。他のボタンは何もしない
		TAB_ELEMENT.addEventListener('auxclick', (event) => {
			// 中ボタンのときだけ閉じる
			if (event.button === 1) {
				event.preventDefault();
				void this.CloseTab(tab.tabId, pane.paneId);
			}
		});

		// タブを右クリックしたとき、そのペインを前面にしてタブメニューを開く。ブラウザのメニューは出さない
		TAB_ELEMENT.addEventListener('contextmenu', (event) => {
			event.preventDefault();
			event.stopPropagation();
			this.activePaneId = pane.paneId;
			this.activeTabId  = tab.tabId;
			this.ShowTabContextMenu(tab.tabId, event.clientX, event.clientY);
		});

		// ドラッグ開始で、移動元のタブとペインを覚え、移動カーソルにする
		TAB_ELEMENT.addEventListener('dragstart', (event) => {
			this.tabDragSourceId     = tab.tabId;
			this.tabDragSourcePaneId = pane.paneId;
			// dataTransfer があるときだけ、移動とタブ ID を載せる
			if (event.dataTransfer) {
				event.dataTransfer.effectAllowed = 'move';
				event.dataTransfer.setData('application/x-tms-mde-tab', tab.tabId);
			}
		});
		// ドロップ先が無ければ別ウィンドウへ切り離し、表示とドラッグ状態は必ず消す
		TAB_ELEMENT.addEventListener('dragend', (event) => {
			// どこにも落ちなかったときだけ、新しいウィンドウへ渡す
			if (event.dataTransfer?.dropEffect === 'none') void this.DetachTabToNewWindow(tab.tabId, pane.paneId, event.screenX, event.screenY);
			this.ClearTabDropIndicators();
			this.tabDragSourceId     = null;
			this.tabDragSourcePaneId = null;
		});

		tabBar.appendChild(TAB_ELEMENT);
	}

	/**
	 * タブバー空白のダブルクリックで無題タブを開く
	 * @param event - ダブルクリック
	 * @param paneId - 対象ペイン
	 * @param tabBar - タブバー
	 */
	private HandleTabBarEmptyDoubleClick(event: MouseEvent, paneId: PaneId, tabBar: HTMLElement): void {
		// ダブルクリックの対象。テキストノードのときは Element ではない
		const TARGET                  = event.target;
		// タブの上か。タブ上のダブルクリックでは無題タブを開かない
		const ON_TAB                  = TARGET instanceof Element && Boolean(TARGET.closest('.tms-mde-tab'));
		// 新規ボタンの上か。ボタン上ではボタン側の処理に任せる
		const ON_NEW_TAB_BUTTON       = TARGET instanceof Element && Boolean(TARGET.closest('.tms-mde-new-tab-button'));
		// タブバーの画面上の矩形
		const TAB_BAR_BOX             = tabBar.getBoundingClientRect();
		// 横スクロールバーの上か。バー上のダブルクリックでは無題タブを開かない
		const IN_HORIZONTAL_SCROLLBAR = IsPointInHorizontalScrollbar(
			// 判定に渡すタブバーの矩形と中身の高さ。単位は px
			{
				// 左端
				left: TAB_BAR_BOX.left,
				// 右端
				right: TAB_BAR_BOX.right,
				// 上端
				top: TAB_BAR_BOX.top,
				// 下端。スクロールバーを含む
				bottom: TAB_BAR_BOX.bottom,
				// 中身の高さ。下端との差がスクロールバー
				clientHeight: tabBar.clientHeight
			},
			event.clientX,
			event.clientY
		);
		// タブ上、新規ボタン上、横スクロールバー上のどれかなら無題タブを開かない
		if (!ShouldOpenUntitledTabOnTabBarDoubleClick({ onTab: ON_TAB, onNewTabButton: ON_NEW_TAB_BUTTON, inHorizontalScrollbar: IN_HORIZONTAL_SCROLLBAR })) {
			return;
		}

		event.preventDefault();
		this.activePaneId = paneId;
		void this.CreateNewTab();
	}

	/**
	 * Web / シェルのメニューを閉じる
	 */
	private DismissAllMenus(): void {
		DismissContextMenus();
		void InvokeBridge(BRIDGE_METHOD.uiDismissMenus);
	}

	/**
	 * タブコンテキストメニューを表示する
	 * @param tabId - タブ ID
	 * @param x - X 座標
	 * @param y - Y 座標
	 */
	private ShowTabContextMenu(tabId: string, x: number, y: number): void {
		DismissContextMenus();
		void InvokeBridge(BRIDGE_METHOD.uiDismissMenus);

		// メニュー対象のタブ。既に閉じていれば undefined
		const TAB       = this.tabs.find((entry) => entry.tabId === tabId);
		// 前面ペイン。無ければ undefined
		const PANE      = this.PANES.get(this.activePaneId);
		// ペイン内の位置。ペインが無い、またはタブが無いときは -1
		const TAB_INDEX = PANE?.tabIds.indexOf(tabId) ?? -1;
		// 設定の並びと、今のタブで押せない項目
		const ENTRIES   = this.BuildConfiguredContextMenuEntries(
			this.settings.contextMenu.tabOrder,
			this.settings.contextMenu.tabHidden,
			// タブメニューの実行時状態。ショートカットと無効の理由を項目ごとに持つ
			{
				// 表示切替。大きいファイルかタブが無いときは無効。どちらか一方でも押せない
				toggleViewMode: { shortcut: this.settings.keybindings.toggleViewMode, disabled: !TAB || TAB.largeFile },
				// アウトライン表示
				toggleOutline: { shortcut: this.settings.keybindings.toggleOutline },
				// 上下分割。タブが無いときは無効
				splitHorizontal: { shortcut: this.settings.keybindings.splitHorizontal, disabled: !TAB },
				// 左右分割。タブが無いときは無効
				splitVertical: { shortcut: this.settings.keybindings.splitVertical, disabled: !TAB },
				// 分割を畳む。ペインが1枚のときは無効
				unsplit: { shortcut: this.settings.keybindings.unsplit, disabled: this.PANES.size <= 1 },
				// このタブを閉じる。タブが無いときは無効
				close: { shortcut: this.settings.keybindings.closeTab, disabled: !TAB },
				// 他のタブを閉じる。ペインが無いかタブが1枚なら無効。どちらか一方でも押せない
				closeOthers: { disabled: !PANE || PANE.tabIds.length <= 1 },
				// 右側を閉じる。位置が無いか右端なら無効
				closeRight: { disabled: !PANE || TAB_INDEX < 0 || TAB_INDEX >= PANE.tabIds.length - 1 },
				// パスをコピー。保存済みパスが無いときは無効
				copyPath: { disabled: !TAB?.filePath },
				// フォルダで表示。保存済みパスが無いときは無効
				showInFolder: { disabled: !TAB?.filePath }
			}
		);

		ShowContextMenuAtPoint(x, y, ENTRIES, (action) => void this.HandleTabContextAction(tabId, action));
	}

	/** 現在のアクティブペインから上部テーブルメニューの活性状態を同期する */
	private SyncNativeTableMenuState(): void {
		// 前面タブ。無ければ表メニューはソース扱いで無効側へ寄る
		const TAB       = this.GetActiveTab();
		// 前面エディタ。未マウントなら null
		const VIEW      = this.editorView;
		// このペインの表示モード。タブが無ければソース
		const VIEW_MODE = TAB ? (this.PANES.get(this.activePaneId)?.viewModes.get(TAB.tabId) ?? TAB.viewMode) : 'source';

		// 表の中にキャレットがあるときの対象。表の外かエディタが無ければ null
		const SNAPSHOT = VIEW ? SnapshotActiveTableMenu(VIEW) : null;
		// ネイティブの表メニューへ渡す活性
		const STATE    = BuildTableMenuEnabledState({
			// エディタがマウントされているか
			hasView: VIEW !== null,
			// ライブプレビュー以外では表編集を出さない
			viewMode: VIEW_MODE,
			// 読み取り専用。エディタが無いときは編集不可
			readOnly: VIEW?.state.readOnly ?? true,
			// キャレットが Markdown 表の中か。対象が無ければ false
			inMarkdownTable: SNAPSHOT?.inMarkdownTable ?? false,
			// 行・列の操作対象。表の外では null
			structure: SNAPSHOT?.structure ?? null,
			// 結合と揃えの対象。表の外では null
			cells: SNAPSHOT?.merge ?? null
		});

		// 直前と同じ活性ならブリッジを呼ばない
		const STATE_JSON = JSON.stringify(STATE);
		// 前回送った JSON と同じときは、メニューを更新しない
		if (STATE_JSON === this.lastTableMenuStateJson) return;
		this.lastTableMenuStateJson = STATE_JSON;
		void InvokeBridge(BRIDGE_METHOD.uiUpdateTableMenuState, STATE).catch(() => undefined);
	}

	/**
	 * ネイティブのテーブルメニューから、右クリックと共通の処理を実行する
	 * @param action - ネイティブメニューから届いた表操作
	 */
	private async HandleNativeTableMenuAction(action: TableMenuAction): Promise<void> {
		// 表を編集するタブ。無ければ何もしない
		const TAB  = this.GetActiveTab();
		// 前面エディタ。無ければ何もしない
		const VIEW = this.editorView;
		// タブかエディタのどちらかが欠けても表は編集しない
		if (!TAB || !VIEW) return;
		// このペインの表示モード。ペイン側が無ければタブの値
		const VIEW_MODE = this.PANES.get(this.activePaneId)?.viewModes.get(TAB.tabId) ?? TAB.viewMode;
		// 今のキャレット位置にある表の対象
		const SNAPSHOT  = SnapshotActiveTableMenu(VIEW);
		// その操作が今押せるか
		const ENABLED   = BuildTableMenuEnabledState({
			// この分岐ではエディタがある
			hasView: true,
			// ライブプレビュー以外では表編集を無効にする
			viewMode: VIEW_MODE,
			// 読み取り専用なら表は編集しない
			readOnly: VIEW.state.readOnly,
			// キャレットが Markdown 表の中か
			inMarkdownTable: SNAPSHOT.inMarkdownTable,
			// 行・列の操作対象。表の外では null
			structure: SNAPSHOT.structure,
			// 結合と揃えの対象。表の外では null
			cells: SNAPSHOT.merge
		});
		// 今の状態で押せない操作は実行しない
		if (!ENABLED[action]) return;

		await this.HandleEditorContextAction(action, action === 'insertTable' ? VIEW.state.selection.main.head : null, null, SNAPSHOT.merge, SNAPSHOT.structure);
		this.SyncNativeTableMenuState();
	}

	/**
	 * エディタコンテキストメニューを表示する
	 * @param event - 右クリックイベント
	 */
	private ShowEditorContextMenu(event: MouseEvent): void {
		DismissContextMenus();
		void InvokeBridge(BRIDGE_METHOD.uiDismissMenus);

		// メニュー対象のタブ。無ければ一部の項目を無効にする
		const TAB               = this.GetActiveTab();
		// 前面エディタ。無ければ編集項目は無効
		const VIEW              = this.editorView;
		// 右クリックした文書位置。座標が本文の外なら null
		const CLICK_POSITION    = VIEW?.posAtCoords({ x: event.clientX, y: event.clientY }) ?? null;
		// その位置のチェックボックス切替。ビューか位置が無ければ null。どちらか一方が欠けても作らない
		const CHECKBOX_ACTION   = VIEW && CLICK_POSITION !== null ? BuildToggleTaskMarkerTransaction(VIEW.state, CLICK_POSITION) : null;
		// 右クリックした Markdown リンクの URL。リンクでなければ null
		const LINK_URL          = VIEW ? FindMarkdownLinkUrlFromMouseEvent(VIEW, event) : null;
		// 空でない選択があるか。エディタが無ければ false
		const HAS_SELECTION     = Boolean(VIEW && VIEW.state.selection.ranges.some((range) => !range.empty));
		// 右クリック位置の結合対象。表の外では null
		const TABLE_MERGE       = VIEW ? SnapshotTableMergeActionFromEvent(VIEW, event) : null;
		// 右クリック位置の行・列対象。表の外では null
		const TABLE_STRUCTURE   = VIEW ? SnapshotTableStructureActionFromEvent(VIEW, event) : null;
		// このペインの表示モード。タブが無ければソース
		const VIEW_MODE         = TAB ? (this.PANES.get(this.activePaneId)?.viewModes.get(TAB.tabId) ?? TAB.viewMode) : 'source';
		// クリックが表ウィジェットの中か。要素でなければ false
		const IN_MARKDOWN_TABLE = event.target instanceof Element && Boolean(event.target.closest('.cm-md-table-wrap'));
		// 設定の並びと、右クリック位置で出せない項目
		const ENTRIES           = this.BuildConfiguredContextMenuEntries(
			this.settings.contextMenu.editorOrder,
			this.settings.contextMenu.editorHidden,
			// 編集メニューの実行時状態。隠す条件と無効の理由を項目ごとに持つ
			{
				// 元に戻す。エディタが無いか履歴が空なら無効。どちらか一方でも押せない
				undo: { shortcut: 'Ctrl+Z', disabled: !VIEW || undoDepth(VIEW.state) === 0 },
				// やり直す。エディタが無いかやり直しが空なら無効。どちらか一方でも押せない
				redo: { shortcut: 'Ctrl+Y', disabled: !VIEW || redoDepth(VIEW.state) === 0 },
				// 切り取り。エディタが無い、読み取り専用、選択が空のどれかなら無効
				cut: { shortcut: 'Ctrl+X', disabled: !VIEW || VIEW.state.readOnly || !HAS_SELECTION },
				// コピー。選択が空なら無効
				copy: { shortcut: 'Ctrl+C', disabled: !HAS_SELECTION },
				// 貼り付け。エディタが無いか読み取り専用なら無効。どちらか一方でも押せない
				paste: { shortcut: 'Ctrl+V', disabled: !VIEW || VIEW.state.readOnly },
				// 書式なし貼り付け。エディタが無いか読み取り専用なら無効。どちらか一方でも押せない
				pastePlain: { shortcut: this.settings.keybindings.pastePlain ?? 'Ctrl+Shift+V', disabled: !VIEW || VIEW.state.readOnly },
				// すべて選択。エディタが無いか本文が空なら無効。どちらか一方でも押せない
				selectAll: { shortcut: 'Ctrl+A', disabled: !VIEW || VIEW.state.doc.length === 0 },
				// 検索。エディタが無いときは無効
				find: { shortcut: this.settings.keybindings.find, disabled: !VIEW },
				// 置換。エディタが無いか読み取り専用なら無効。どちらか一方でも押せない
				replace: { shortcut: this.settings.keybindings.replace, disabled: !VIEW || VIEW.state.readOnly },
				// チェック切替。対象行でなければ隠す
				toggleCheckbox: { shortcut: this.settings.keybindings.toggleCheckbox, hidden: !CHECKBOX_ACTION },
				// 表の挿入。ライブプレビュー以外か、既に表の中では隠す。どちらか一方でも出さない
				insertTable: { hidden: VIEW_MODE !== 'live-preview' || IN_MARKDOWN_TABLE, disabled: !VIEW || VIEW.state.readOnly },
				// 行を上へ挿入。行対象でなければ隠す
				insertTableRowsBefore: { hidden: TABLE_STRUCTURE?.axis !== 'row', disabled: !VIEW || VIEW.state.readOnly },
				// 行を下へ挿入。行対象でなければ隠す
				insertTableRowsAfter: { hidden: TABLE_STRUCTURE?.axis !== 'row', disabled: !VIEW || VIEW.state.readOnly },
				// 行を削除。行対象でなければ隠し、削除できない位置は無効
				deleteTableRows: { hidden: TABLE_STRUCTURE?.axis !== 'row', disabled: !VIEW || VIEW.state.readOnly || !TABLE_STRUCTURE?.canDelete },
				// 行を上へ移動。行対象でなければ隠し、先頭では無効
				moveTableRowsUp: { hidden: TABLE_STRUCTURE?.axis !== 'row', disabled: !VIEW || VIEW.state.readOnly || !TABLE_STRUCTURE?.canMovePrevious },
				// 行を下へ移動。行対象でなければ隠し、末尾では無効
				moveTableRowsDown: { hidden: TABLE_STRUCTURE?.axis !== 'row', disabled: !VIEW || VIEW.state.readOnly || !TABLE_STRUCTURE?.canMoveNext },
				// 列を左へ挿入。列対象でなければ隠す
				insertTableColumnsBefore: { hidden: TABLE_STRUCTURE?.axis !== 'column', disabled: !VIEW || VIEW.state.readOnly },
				// 列を右へ挿入。列対象でなければ隠す
				insertTableColumnsAfter: { hidden: TABLE_STRUCTURE?.axis !== 'column', disabled: !VIEW || VIEW.state.readOnly },
				// 列を削除。列対象でなければ隠し、削除できない位置は無効
				deleteTableColumns: { hidden: TABLE_STRUCTURE?.axis !== 'column', disabled: !VIEW || VIEW.state.readOnly || !TABLE_STRUCTURE?.canDelete },
				// 列を左へ移動。列対象でなければ隠し、左端では無効
				moveTableColumnsLeft: { hidden: TABLE_STRUCTURE?.axis !== 'column', disabled: !VIEW || VIEW.state.readOnly || !TABLE_STRUCTURE?.canMovePrevious },
				// 列を右へ移動。列対象でなければ隠し、右端では無効
				moveTableColumnsRight: { hidden: TABLE_STRUCTURE?.axis !== 'column', disabled: !VIEW || VIEW.state.readOnly || !TABLE_STRUCTURE?.canMoveNext },
				// 列の左詰め。列選択でもセルの上でもなければ隠す
				alignTableColumnLeft: { hidden: !TableColumnAlignTargetFromSnapshots(TABLE_STRUCTURE, TABLE_MERGE), disabled: !VIEW || VIEW.state.readOnly },
				// 列の中央揃え。列選択でもセルの上でもなければ隠す
				alignTableColumnCenter: { hidden: !TableColumnAlignTargetFromSnapshots(TABLE_STRUCTURE, TABLE_MERGE), disabled: !VIEW || VIEW.state.readOnly },
				// 列の右詰め。列選択でもセルの上でもなければ隠す
				alignTableColumnRight: { hidden: !TableColumnAlignTargetFromSnapshots(TABLE_STRUCTURE, TABLE_MERGE), disabled: !VIEW || VIEW.state.readOnly },
				// セル結合。結合できない選択では隠す
				mergeTableCells: { hidden: !TABLE_MERGE?.canMerge, disabled: !VIEW || VIEW.state.readOnly },
				// 結合解除。結合セルでなければ隠す
				unmergeTableCells: { hidden: !TABLE_MERGE?.canUnmerge, disabled: !VIEW || VIEW.state.readOnly },
				// 左揃え。表の外では隠す
				alignTableCellLeft: { hidden: !TABLE_MERGE, disabled: !VIEW || VIEW.state.readOnly },
				// 中央揃え。表の外では隠す
				alignTableCellCenter: { hidden: !TABLE_MERGE, disabled: !VIEW || VIEW.state.readOnly },
				// 右揃え。表の外では隠す
				alignTableCellRight: { hidden: !TABLE_MERGE, disabled: !VIEW || VIEW.state.readOnly },
				// 上揃え。表の外では隠す
				valignTableCellTop: { hidden: !TABLE_MERGE, disabled: !VIEW || VIEW.state.readOnly },
				// 上下中央。表の外では隠す
				valignTableCellMiddle: { hidden: !TABLE_MERGE, disabled: !VIEW || VIEW.state.readOnly },
				// 下揃え。表の外では隠す
				valignTableCellBottom: { hidden: !TABLE_MERGE, disabled: !VIEW || VIEW.state.readOnly },
				// リンクを開く。対応 URL でなければ隠す
				openLink: { hidden: !LINK_URL || !IsSupportedExternalLinkUrl(LINK_URL) },
				// 見出しをすべて折りたたむ。折りたためる見出しが無ければ無効
				collapseAllHeadings: { disabled: !VIEW || !HasFoldableHeadings(VIEW.state) },
				// 見出しをすべて展開する。折りたたみ中が無ければ無効
				expandAllHeadings: { disabled: !VIEW || !HasCollapsedHeadings(VIEW.state) },
				// 表示切替。大きいファイルかタブが無いときは無効。どちらか一方でも押せない
				toggleViewMode: { shortcut: this.settings.keybindings.toggleViewMode, disabled: !TAB || TAB.largeFile },
				// アウトライン表示
				toggleOutline: { shortcut: this.settings.keybindings.toggleOutline },
				// 上下分割。タブが無いときは無効
				splitHorizontal: { shortcut: this.settings.keybindings.splitHorizontal, disabled: !TAB },
				// 左右分割。タブが無いときは無効
				splitVertical: { shortcut: this.settings.keybindings.splitVertical, disabled: !TAB },
				// 分割を畳む。ペインが1枚のときは無効
				unsplit: { shortcut: this.settings.keybindings.unsplit, disabled: this.PANES.size <= 1 }
			}
		);

		ShowContextMenuAtPoint(event.clientX, event.clientY, ENTRIES, (action) => {
			void this.HandleEditorContextAction(action, CLICK_POSITION, LINK_URL, TABLE_MERGE, TABLE_STRUCTURE);
		});
	}

	/**
	 * エディタ本文への貼り付けを処理する
	 * @param event - 貼り付けイベント
	 * @param view - エディタ
	 * @returns 処理したか
	 */
	private HandleEditorPaste(event: ClipboardEvent, view: EditorView): boolean {
		// 読み取り専用か、表や検索などエディタ本文以外の貼り付けでは捕捉しない。どちらか一方でもブラウザへ返す
		if (view.state.readOnly || ShouldSkipEditorPasteCapture(event)) {
			return false;
		}

		event.preventDefault();
		// 書式なし貼り付けのショートカット中は、ここでスマート貼り付けを重ねない
		if (this.suppressSmartPaste) {
			return true;
		}

		void this.PasteIntoEditor(view, 'smart');
		return true;
	}

	/**
	 * クリップボード内容を本文へ挿入する
	 * @param view - エディタ
	 * @param mode - 貼り付けの方式。省略時は smart（HTML や画像を Markdown にする）
	 */
	private async PasteIntoEditor(view: EditorView, mode: 'smart' | 'plain' = 'smart'): Promise<void> {
		// 読み取り専用の本文には貼らない
		if (view.state.readOnly) {
			return;
		}

		try {
			// シェルが整形した貼り付け結果。失敗時は ok が false
			const RESULT = await InvokeBridge<PasteForEditorResult>(BRIDGE_METHOD.clipboardPasteForEditor, { mode });
			// シェルが失敗を返したときは、理由があればそれを出す
			if (!RESULT.ok) {
				ShowToast(RESULT.error ?? '貼り付けに失敗しました。');
				return;
			}

			// 空のクリップボードは本文を変えない
			if (!RESULT.text) {
				return;
			}

			view.dispatch({ ...view.state.replaceSelection(RESULT.text), userEvent: 'input.paste' });
		} catch (error) {
			ShowToast(`貼り付けに失敗しました: ${this.FormatError(error)}`);
		}
	}

	/**
	 * 保存設定の順序・表示状態へ実行時状態を重ね、描画項目を生成する
	 * @param order - 項目順
	 * @param hiddenItems - 非表示項目ID
	 * @param overrides - 実行時状態
	 * @returns 描画項目
	 */
	private BuildConfiguredContextMenuEntries(order: string[], hiddenItems: string[], overrides: Record<string, Omit<ContextMenuEntry, 'id' | 'label'>>): ContextMenuEntry[] {
		// 設定で隠す項目 ID
		const HIDDEN = new Set(hiddenItems);
		// 並び順どおりの描画項目。実行時の活性は overrides で上書きする
		return order.map((itemId) => ({
			// 設定順の項目 ID
			id: itemId,
			// 表示名。未知の ID はその文字列のまま出す
			label: CONTEXT_MENU_ITEM_LABELS[itemId] ?? itemId,
			// 設定で隠す項目か
			hidden: HIDDEN.has(itemId),
			// 区切り線の項目か
			separator: IsContextMenuSeparator(itemId),
			...overrides[itemId]
		}));
	}

	/**
	 * エディタの右クリックコマンドを実行する
	 * @param action - コマンドID
	 * @param clickPosition - 右クリックした文書位置
	 * @param linkUrl - 右クリックしたリンクURL
	 * @param tableMerge - 右クリック時点の表対象
	 * @param tableStructure - 右クリック時点の行・列対象
	 */
	private async HandleEditorContextAction(action: string, clickPosition: number | null, linkUrl: string | null, tableMerge?: TableMergeMenuSnapshot | null, tableStructure?: TableStructureMenuSnapshot | null): Promise<void> {
		// コマンドを実行するエディタ。未マウントなら何もしない
		const VIEW = this.editorView;
		// エディタが無いときは右クリック操作を実行できない
		if (!VIEW) {
			return;
		}

		try {
			// 元に戻すとやり直しは、履歴操作だけして本文コマンドへ進まない
			if (action === 'undo' || action === 'redo') {
				(action === 'undo' ? undo : redo)(VIEW);
				VIEW.focus();
				return;
			}

			// コピーと切り取りは、選択文字列をクリップボードへ書く
			if (action === 'copy' || action === 'cut') {
				// 選択範囲を連結した文字列。空の選択は空文字
				const TEXT = VIEW.state.selection.ranges.map((range) => VIEW.state.sliceDoc(range.from, range.to)).join(VIEW.state.lineBreak);
				await InvokeBridge(BRIDGE_METHOD.clipboardWriteText, { text: TEXT });
				// 切り取りのときだけ、選択を本文から消す
				if (action === 'cut') {
					VIEW.dispatch({ ...VIEW.state.replaceSelection(''), userEvent: 'delete.cut' });
				}
				VIEW.focus();
				return;
			}

			// 貼り付けと書式なし貼り付けは、モードだけ変えて同じ挿入を使う
			if (action === 'paste' || action === 'pastePlain') {
				await this.PasteIntoEditor(VIEW, action === 'pastePlain' ? 'plain' : 'smart');
				VIEW.focus();
				return;
			}

			// 本文全体を選択する
			if (action === 'selectAll') {
				selectAll(VIEW);
				VIEW.focus();
				return;
			}

			// 検索か置換のパネルを開く。置換は読み取り専用側で既に無効
			if (action === 'find' || action === 'replace') {
				this.OpenActiveSearchPanel(action);
				return;
			}

			// 表を挿入する。ダイアログを閉じたら何も入れない
			if (action === 'insertTable') {
				// 列数とデータ行数。キャンセルなら null
				const OPTIONS = await ShowInsertTableDialog();
				// キャンセルされたら表は入れず、フォーカスだけ戻す
				if (!OPTIONS) {
					VIEW.focus();
					return;
				}
				// 挿入する Markdown の表
				const MARKDOWN = CreateMarkdownTable(OPTIONS.columns, OPTIONS.dataRows);
				// 挿入位置。右クリック位置が無ければキャレット。文書長を超えない
				const POSITION = Math.min(clickPosition ?? VIEW.state.selection.main.head, VIEW.state.doc.length);
				// 表の挿入を入力操作として記録する
				VIEW.dispatch({
					// その位置へ表を入れる変更
					changes: BuildTableInsertionChange(VIEW.state, POSITION, MARKDOWN),
					// 入力として履歴に残す
					userEvent: 'input.type'
				});
				VIEW.focus();
				return;
			}

			// 行・列の挿入、削除、移動。表メニュー以外の操作では null
			const STRUCTURE_ACTION = TableStructureActionFromContextMenu(action);
			// 行・列操作であり、右クリック時の対象が残っているときだけ適用する。どちらか一方が欠けても進まない
			if (STRUCTURE_ACTION && tableStructure) {
				// 適用できなかったときはフォーカスだけ戻す
				if (!ApplyTableStructureSnapshot(VIEW, tableStructure, STRUCTURE_ACTION)) VIEW.focus();
				return;
			}

			// 結合か結合解除であり、右クリック時のセル対象があるときだけ適用する。どちらか一方が欠けても進まない
			if ((action === 'mergeTableCells' || action === 'unmergeTableCells') && tableMerge) {
				// 適用できなかったときはフォーカスだけ戻す
				if (!ApplyTableMergeSnapshot(VIEW, tableMerge, action === 'mergeTableCells' ? 'merge' : 'unmerge')) {
					VIEW.focus();
				}
				return;
			}

			// 横揃えか縦揃えの差分。表メニュー以外の操作では null
			const ALIGN_PATCH = TableAlignPatchFromAction(action);
			// 揃え操作であり、右クリック時のセル対象があるときだけ適用する。どちらか一方が欠けても進まない
			if (ALIGN_PATCH && tableMerge) {
				// 適用できなかったときはフォーカスだけ戻す
				if (!ApplyTableAlignSnapshot(VIEW, tableMerge, ALIGN_PATCH)) {
					VIEW.focus();
				}
				return;
			}

			// 列の横位置。列の揃えコマンドでなければ null
			const COLUMN_ALIGN = TableColumnAlignFromAction(action);
			// 列の揃え操作のときだけ、右クリック時点の列範囲へ書く
			if (COLUMN_ALIGN) {
				// 書く列範囲。列選択を優先し、無ければセル範囲の列。どちらも無ければ null
				const COLUMN_TARGET = TableColumnAlignTargetFromSnapshots(tableStructure, tableMerge);
				// 対象が無い、または文書が変わらなかったときはフォーカスだけ戻す。どちらか一方でも戻す
				if (!COLUMN_TARGET || !ApplyTableColumnAlignSnapshot(VIEW, COLUMN_TARGET, COLUMN_ALIGN)) {
					VIEW.focus();
				}
				return;
			}

			// チェック切替であり、右クリック位置があるときだけ印を反転する。どちらか一方が欠けても進まない
			if (action === 'toggleCheckbox' && clickPosition !== null) {
				// タスク印を反転するトランザクション。対象行でなければ null
				const SPEC = BuildToggleTaskMarkerTransaction(VIEW.state, Math.min(clickPosition, VIEW.state.doc.length));
				// 対象行のときだけ印を変える
				if (SPEC) {
					VIEW.dispatch(SPEC);
				}
				VIEW.focus();
				return;
			}

			// 対応する外部 URL のときだけ開く。リンク、URL、対応スキームのどれか一つが欠けても開かない
			if (action === 'openLink' && linkUrl && IsSupportedExternalLinkUrl(linkUrl)) {
				await InvokeBridge(BRIDGE_METHOD.shellOpenExternal, { url: linkUrl });
				return;
			}

			// 折りたためる見出しをすべて閉じる
			if (action === 'collapseAllHeadings') {
				CollapseAllHeadings(VIEW);
				VIEW.focus();
				return;
			}

			// 折りたたんだ見出しをすべて開く
			if (action === 'expandAllHeadings') {
				ExpandAllHeadings(VIEW);
				VIEW.focus();
				return;
			}

			// ライブプレビューとソースを切り替える
			if (action === 'toggleViewMode') {
				this.ToggleActiveTabViewMode();
				// アウトラインの表示を切り替える
			} else if (action === 'toggleOutline') {
				this.ToggleOutline();
				// 上下か左右に分割する。どちらでもない操作はこの分岐に入らない
			} else if (action === 'splitHorizontal' || action === 'splitVertical') {
				this.SplitActiveView(action === 'splitHorizontal' ? 'horizontal' : 'vertical');
				// 分割を畳む
			} else if (action === 'unsplit') {
				this.UnsplitActiveView();
			}
		} catch (error) {
			ShowErrorMessage(this.FormatError(error));
		}
	}

	/**
	 * タブコンテキストメニュー操作を処理する
	 * @param tabId - タブ ID
	 * @param action - アクション ID
	 */
	private async HandleTabContextAction(tabId: string, action: string): Promise<void> {
		// 操作するタブ。既に閉じていれば undefined
		const TAB  = this.tabs.find((entry) => entry.tabId === tabId);
		// 前面ペイン。無ければ操作できない
		const PANE = this.PANES.get(this.activePaneId);
		// タブかペインのどちらかが欠けてもメニュー操作は実行しない
		if (!TAB || !PANE) {
			return;
		}

		// そのタブを前面にしてから表示モードを切り替える
		if (action === 'toggleViewMode') {
			this.ActivateTab(tabId, this.activePaneId, { recordRecent: true });
			this.ToggleActiveTabViewMode();
			return;
		}

		// アウトラインの表示を切り替える。タブの選択は変えない
		if (action === 'toggleOutline') {
			this.ToggleOutline();
			return;
		}

		// そのタブを前面にしてから上下か左右に分割する。どちらでもない操作はこの分岐に入らない
		if (action === 'splitHorizontal' || action === 'splitVertical') {
			this.ActivateTab(tabId, this.activePaneId, { recordRecent: true });
			this.SplitActiveView(action === 'splitHorizontal' ? 'horizontal' : 'vertical');
			return;
		}

		// そのタブを前面にしてから分割を畳む
		if (action === 'unsplit') {
			this.ActivateTab(tabId, this.activePaneId, { recordRecent: true });
			this.UnsplitActiveView();
			return;
		}

		// このタブを閉じる
		if (action === 'close') {
			await this.CloseTab(tabId);
			return;
		}

		// このタブ以外を閉じる。保存確認で残したタブがあればそこで止める
		if (action === 'closeOthers') {
			for (const OTHER_TAB_ID of [...PANE.tabIds]) {
				// 操作中のタブは残す
				if (OTHER_TAB_ID !== tabId) {
					// 閉じられたか。保存確認でキャンセルなら false
					const CLOSED = await this.CloseTab(OTHER_TAB_ID, PANE.paneId);
					// キャンセルされたら残りのタブは閉じない
					if (!CLOSED) {
						break;
					}
				}
			}

			return;
		}

		// このタブより右を閉じる。保存確認で残したタブがあればそこで止める
		if (action === 'closeRight') {
			// このタブの位置。見つからなければ -1 で、右は空になる
			const INDEX = PANE.tabIds.indexOf(tabId);
			for (const OTHER_TAB_ID of PANE.tabIds.slice(INDEX + 1)) {
				// 閉じられたか。保存確認でキャンセルなら false
				const CLOSED = await this.CloseTab(OTHER_TAB_ID, PANE.paneId);
				// キャンセルされたらさらに右は閉じない
				if (!CLOSED) {
					break;
				}
			}

			return;
		}

		// 保存済みパスをクリップボードへ書く。未保存は空文字
		if (action === 'copyPath') {
			await InvokeBridge(BRIDGE_METHOD.clipboardWriteText, { text: TAB.filePath ?? '' });
			return;
		}

		// 保存済みパスがあるときだけ、エクスプローラーでそのファイルを表示する。パスが無ければ何もしない
		if (action === 'showInFolder' && TAB.filePath) {
			await InvokeBridge(BRIDGE_METHOD.shellShowInFolder, { filePath: TAB.filePath });
		}
	}

	/**
	 * タブを同一ペイン内で並べ替えるか、別ペインへ移動する
	 * @param sourceTabId - 動かすタブ ID
	 * @param sourcePaneId - 移動元ペイン
	 * @param targetPaneId - 移動先ペイン
	 * @param targetIndex - 移動先での位置。省略時は末尾
	 */
	private MoveOrReorderTab(sourceTabId: string, sourcePaneId: PaneId, targetPaneId: PaneId, targetIndex?: number): void {
		// 移動元ペイン。無ければ動かさない
		const SOURCE_PANE = this.PANES.get(sourcePaneId);
		// 移動先ペイン。無ければ動かさない
		const TARGET_PANE = this.PANES.get(targetPaneId);
		// 移動元か移動先のどちらかが欠けてもタブは動かさない
		if (!SOURCE_PANE || !TARGET_PANE) return;
		// 移動元での位置。既に無ければ -1
		const SOURCE_INDEX = SOURCE_PANE.tabIds.indexOf(sourceTabId);
		// 移動元にタブが残っていないときは何もしない
		if (SOURCE_INDEX < 0) return;

		SOURCE_PANE.tabIds.splice(SOURCE_INDEX, 1);
		// 移動先に同じタブが既にある位置。無ければ -1
		const EXISTING_INDEX = TARGET_PANE.tabIds.indexOf(sourceTabId);
		// 移動先に重複があるときだけ、先に取り除く
		if (EXISTING_INDEX >= 0) TARGET_PANE.tabIds.splice(EXISTING_INDEX, 1);
		// 挿入位置。省略時は末尾。範囲外は 0 から末尾へ収める。単位は添字
		const INSERTION_INDEX = targetIndex === undefined ? TARGET_PANE.tabIds.length : Math.min(Math.max(targetIndex, 0), TARGET_PANE.tabIds.length);
		TARGET_PANE.tabIds.splice(INSERTION_INDEX, 0, sourceTabId);
		// 移動元に残っているエディタ状態。無ければ undefined
		const STATE = SOURCE_PANE.editorStates.get(sourceTabId);
		// 状態があるときだけ移動先へ写す
		if (STATE) TARGET_PANE.editorStates.set(sourceTabId, STATE);
		// 移動元の表示モード。無ければ undefined
		const VIEW_MODE = SOURCE_PANE.viewModes.get(sourceTabId);
		// 表示モードがあるときだけ移動先へ写す
		if (VIEW_MODE) TARGET_PANE.viewModes.set(sourceTabId, VIEW_MODE);
		TARGET_PANE.activeTabId  = sourceTabId;
		TARGET_PANE.recentTabIds = RecordTabFocus(TARGET_PANE.recentTabIds, sourceTabId);

		// 別ペインへ移したときだけ、移動元から状態と履歴を外し、選択が動いたタブなら直前に選んでいたタブ、無ければ1つ左を選ぶ。同じペイン内の並べ替えは移動元と移動先が同じなので外さない
		if (SOURCE_PANE !== TARGET_PANE) {
			SOURCE_PANE.editorStates.delete(sourceTabId);
			SOURCE_PANE.viewModes.delete(sourceTabId);
			this.SelectTabAfterRemoval(SOURCE_PANE, sourceTabId, SOURCE_INDEX);
		}
		// 移動元が空になり、他のペインが残っているときだけ、そのペインをレイアウトから外す。どちらか一方では外さない
		if (SOURCE_PANE.tabIds.length === 0 && this.PANES.size > 1) {
			this.paneLayout = RemovePane(this.paneLayout, sourcePaneId) ?? CreatePaneLayout(targetPaneId);
			this.PANES.delete(sourcePaneId);
		}
		this.activePaneId = targetPaneId;
		this.activeTabId  = sourceTabId;
		this.MountActiveEditor();
	}

	/**
	 * タブを指定ペインのコンテンツ領域へ分割配置する
	 * @param tab - 新しいペインへ置くタブ
	 * @param targetPaneId - 分割する側のペイン
	 * @param placement - ドロップ位置から決めた分割方向
	 * @param sourcePaneId - 移動元ペイン。同一ペインの分割では省略できる
	 */
	private SplitTabIntoNewPane(tab: TabRuntime, targetPaneId: PaneId, placement: PaneDropPlacement, sourcePaneId?: PaneId): void {
		// 分割する側のペイン。無ければ分けない
		const TARGET_PANE = this.PANES.get(targetPaneId);
		// ドラッグ元のペイン。別ウィンドウ由来などで ID が無ければ null
		const SOURCE_PANE = sourcePaneId ? this.PANES.get(sourcePaneId) : null;
		// 分割先が無いか、移動元 ID があるのにペインが無いときは分けない。どちらの欠けでも戻る
		if (!TARGET_PANE || (sourcePaneId && !SOURCE_PANE)) return;

		this.PersistActiveEditorState();
		// 新しいペインの ID
		const PANE_ID   = `pane-${crypto.randomUUID()}`;
		// 分割ノードの ID
		const SPLIT_ID  = `split-${crypto.randomUUID()}`;
		// 新しいペインの表示モード。移動元が無ければタブの値
		const VIEW_MODE = SOURCE_PANE?.viewModes.get(tab.tabId) ?? tab.viewMode;
		// 新しいペインの本文。移動元に状態が無ければ作り直す
		const STATE     = SOURCE_PANE?.editorStates.get(tab.tabId) ?? this.CreatePaneEditorState(tab, tab.editorState.doc.toString(), VIEW_MODE);
		// 分割で増やす実行時ペイン
		this.PANES.set(PANE_ID, {
			// 新しいペイン ID
			paneId: PANE_ID,
			// ドラッグしたタブだけを載せる
			tabIds: [tab.tabId],
			// そのタブを選択状態にする
			activeTabId: tab.tabId,
			// 新しいペインのエディタ状態
			editorStates: new Map([[tab.tabId, STATE]]),
			// 新しいペインの表示モード
			viewModes: new Map([[tab.tabId, VIEW_MODE]]),
			// 選択履歴。載せたタブから始める
			recentTabIds: [tab.tabId]
		});
		this.paneLayout = SplitPane(this.paneLayout, targetPaneId, PANE_ID, SPLIT_ID, placement.direction, placement.newPanePosition);

		// 同じウィンドウ内の移動元があるときだけ、元の並びからタブを外す
		if (SOURCE_PANE) {
			// 移動元がそのペインの最後の1枚か。最後の1枚はビューを残す
			const KEEP_ORIGINAL_VIEW = SOURCE_PANE.paneId === targetPaneId && SOURCE_PANE.tabIds.length === 1;
			// 最後の1枚でないときだけ、移動元からタブと状態を外す
			if (!KEEP_ORIGINAL_VIEW) {
				// 外す前の並びでの位置。選択中だったときの次のタブを決めるのに使う
				const REMOVED_INDEX = SOURCE_PANE.tabIds.indexOf(tab.tabId);
				SOURCE_PANE.tabIds  = SOURCE_PANE.tabIds.filter((tabId) => tabId !== tab.tabId);
				SOURCE_PANE.editorStates.delete(tab.tabId);
				SOURCE_PANE.viewModes.delete(tab.tabId);
				// 外したタブを履歴から除く。選択中だったなら直前に選んでいたタブ、無ければ1つ左を選ぶ
				this.SelectTabAfterRemoval(SOURCE_PANE, tab.tabId, REMOVED_INDEX);
			}
			// 移動元が空になったら、そのペインをレイアウトから外す
			if (SOURCE_PANE.tabIds.length === 0) {
				this.paneLayout = RemovePane(this.paneLayout, SOURCE_PANE.paneId) ?? CreatePaneLayout(PANE_ID);
				this.PANES.delete(SOURCE_PANE.paneId);
			}
		}

		this.activePaneId = PANE_ID;
		this.activeTabId  = tab.tabId;
		this.MountActiveEditor();
		this.RefreshStatusBar();
	}

	/** タブの分割ドロップ表示を消去する */
	private ClearTabDropIndicators(): void {
		this.EDITOR_HOST_ELEMENT.querySelectorAll<HTMLElement>('.tms-mde-editor-pane[data-tab-drop-zone]').forEach((pane) => delete pane.dataset.tabDropZone);
		this.EDITOR_HOST_ELEMENT.querySelectorAll<HTMLElement>('.tms-mde-pane-editor-surface.is-tab-drag-over').forEach((surface) => surface.classList.remove('is-tab-drag-over'));
		this.EDITOR_HOST_ELEMENT.querySelectorAll<HTMLElement>('.tms-mde-pane-tab-bar[data-tab-drop-index]').forEach((tabBar) => delete tabBar.dataset.tabDropIndex);
		this.EDITOR_HOST_ELEMENT.querySelectorAll<HTMLElement>('.tms-mde-tab.is-tab-drop-before, .tms-mde-tab.is-tab-drop-after').forEach((tab) => tab.classList.remove('is-tab-drop-before', 'is-tab-drop-after'));
	}

	/**
	 * タブバー上のマウス位置から、ドラッグ元を除去した後の挿入位置を算出する
	 * @param tabBar - 位置を測るタブバー
	 * @param clientX - ビューポート上のマウス X
	 * @param excludedTabId - 幅の計算から除くドラッグ中のタブ。別ペインから来たときは省略
	 * @returns ドラッグ元を除いたあとの挿入位置。0 が先頭
	 */
	private CalculateTabBarDropIndex(tabBar: HTMLElement, clientX: number, excludedTabId?: string): number {
		// 幅の計算から除いたタブ要素。ドラッグ元を除く
		const TABS = [...tabBar.querySelectorAll<HTMLElement>('.tms-mde-tab')].filter((element) => element.dataset.tabId !== excludedTabId);
		return CalculateTabDropIndex(
			TABS.map((element) => element.getBoundingClientRect()),
			clientX
		);
	}

	/**
	 * タブバーへ挿入位置マーカーを表示する
	 * @param tabBar - マーカーを出すタブバー
	 * @param paneId - そのタブバーのペイン
	 * @param clientX - ビューポート上のマウス X
	 * @returns マーカーを置いた挿入位置。0 が先頭
	 */
	private ShowTabBarDropIndicator(tabBar: HTMLElement, paneId: PaneId, clientX: number): number {
		this.ClearTabDropIndicators();
		// 同じペイン内のドラッグなら、そのタブを幅の計算から除く。別ペインなら undefined
		const EXCLUDED_TAB_ID       = this.tabDragSourcePaneId === paneId ? (this.tabDragSourceId ?? undefined) : undefined;
		// 挿入位置の計算に使うタブ。ドラッグ元は除く
		const TABS                  = [...tabBar.querySelectorAll<HTMLElement>('.tms-mde-tab')].filter((element) => element.dataset.tabId !== EXCLUDED_TAB_ID);
		// マウス位置の挿入添字。0 が先頭
		const TARGET_INDEX          = CalculateTabDropIndex(
			TABS.map((element) => element.getBoundingClientRect()),
			clientX
		);
		tabBar.dataset.tabDropIndex = String(TARGET_INDEX);
		// 途中へ入れるときは、そのタブの左に印を出す
		if (TARGET_INDEX < TABS.length) TABS[TARGET_INDEX].classList.add('is-tab-drop-before');
		else TABS.at(-1)?.classList.add('is-tab-drop-after');
		return TARGET_INDEX;
	}

	/**
	 * ウィンドウ外へドロップされたタブを新しいプロセスへ引き渡す
	 * @param tabId - 新しいウィンドウへ渡すタブ
	 * @param paneId - そのタブがいたペイン
	 * @param screenX - 新しいウィンドウの画面 X
	 * @param screenY - 新しいウィンドウの画面 Y
	 */
	private async DetachTabToNewWindow(tabId: string, paneId: PaneId, screenX: number, screenY: number): Promise<void> {
		// 引き渡すタブ。既に閉じていれば何もしない
		const TAB = this.tabs.find((entry) => entry.tabId === tabId);
		// タブが残っていないときは新しいウィンドウを作らない
		if (!TAB) return;
		this.PersistActiveEditorState();
		try {
			// 新しいプロセスがタブを受け取ったか。失敗時は catch へ落ちる
			const RESULT = await InvokeBridge<{ detached: boolean }>(BRIDGE_METHOD.windowDetachTab, {
				// 新しいウィンドウの画面 X。単位は px
				screenX,
				// 新しいウィンドウの画面 Y。単位は px
				screenY,
				// 引き渡すタブの本文と保存状態
				tab: {
					// タブの題名
					title: TAB.title,
					// 保存済みパス。未保存は null
					filePath: TAB.filePath,
					// 今の本文
					text: TAB.editorState.doc.toString(),
					// 最後に保存した本文。未保存の比較に使う
					savedText: TAB.savedText,
					// 保存に使う文字コード
					encoding: TAB.encoding,
					// 代表の改行
					eol: TAB.eol,
					// 行ごとに改行が混在しているか
					eolMixed: TAB.eolMixed,
					// 未保存か
					dirty: TAB.dirty,
					// 大きいファイルとしてソース固定か
					largeFile: TAB.largeFile,
					// このペインの表示モード。ペイン側が無ければタブの値
					viewMode: this.PANES.get(paneId)?.viewModes.get(tabId) ?? TAB.viewMode,
					// 行ごとの改行。空配列は後で読み直す対象ではない
					lineEols: TAB.lineEols
				}
			});
			// 受け取りに成功したときだけ、このウィンドウからタブを外す
			if (RESULT.detached) await this.CloseTab(tabId, paneId, true, true);
		} catch (error) {
			ShowErrorMessage(`タブを別ウィンドウへ移動できませんでした: ${this.FormatError(error)}`);
		}
	}

	// ----------------------------------------------
	// エディタの配置
	// ----------------------------------------------

	/**
	 * アクティブエディタをマウントする
	 */
	private MountActiveEditor(): void {
		this.EDITOR_VIEWS.forEach((view) => view.destroy());
		this.EDITOR_VIEWS.clear();
		this.editorView                    = null;
		this.EDITOR_HOST_ELEMENT.innerHTML = '';
		this.EDITOR_HOST_ELEMENT.appendChild(this.RenderPaneLayoutNode(this.paneLayout));
		this.RenderTabBar();
		this.ActivatePane(this.activePaneId);
		this.RenderOutline();
		this.ApplyEditorZoom();
	}

	/**
	 * 分割ツリーをDOMへ変換する
	 * @param node - 描画する分割木の節
	 * @returns その節に対応する要素
	 */
	private RenderPaneLayoutNode(node: PaneLayoutNode): HTMLElement {
		// 葉のペインはホスト要素だけを返す
		if (node.kind === 'pane') return this.CreatePaneHost(node.paneId);

		// 二つに分けるコンテナー
		const CONTAINER           = document.createElement('div');
		CONTAINER.className       = `tms-mde-pane-split is-${node.direction}`;
		CONTAINER.dataset.splitId = node.splitId;
		// 前側の子
		const FIRST               = this.RenderPaneLayoutNode(node.first);
		// 比率を変える境界
		const DIVIDER             = this.CreateSplitDivider(node, CONTAINER);
		// 後側の子
		const SECOND              = this.RenderPaneLayoutNode(node.second);
		CONTAINER.append(FIRST, DIVIDER, SECOND);
		this.ApplySplitRatio(node, CONTAINER);
		return CONTAINER;
	}

	/**
	 * エディタペインとペイン固有タブバーを生成する
	 * @param paneId - ホストを作るペイン
	 * @returns タブバーと編集面を含むペイン要素
	 */
	private CreatePaneHost(paneId: PaneId): HTMLElement {
		// 描画するペイン。ID が無ければ例外にする
		const PANE = this.PANES.get(paneId);
		// レイアウトにあるのに実行時ペインが無いときは、壊れた状態として止める
		if (!PANE) throw new Error(`ペインが見つかりません: ${paneId}`);

		// タブバーと編集面を含むペイン要素
		const HOST             = document.createElement('section');
		HOST.className         = 'tms-mde-editor-pane';
		HOST.dataset.paneId    = paneId;
		// タブバーと新規ボタンの枠
		const TAB_WRAP         = document.createElement('div');
		TAB_WRAP.className     = 'tms-mde-pane-tab-bar-wrap';
		// このペインのタブを並べるバー
		const TAB_BAR          = document.createElement('div');
		TAB_BAR.className      = 'tms-mde-pane-tab-bar';
		TAB_BAR.dataset.paneId = paneId;
		// 横ホイールでタブバーを横スクロールする。縦スクロールに使うホイールはブラウザに任せる
		TAB_BAR.addEventListener(
			'wheel',
			(event) => {
				// 横スクロールとして消費できたときだけ、ページのスクロールを止める
				if (ApplyTabBarWheelScroll(TAB_BAR, event)) event.preventDefault();
			},
			{ passive: false }
		);
		// タブをドラッグ中だけ、バー上の挿入位置を示す。ドラッグ外は何もしない
		TAB_BAR.addEventListener('dragover', (event) => {
			// タブのドラッグでなければ挿入位置を出さない
			if (!this.tabDragSourceId) return;
			event.preventDefault();
			// dataTransfer があるときだけ移動カーソルにする
			if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
			this.ShowTabBarDropIndicator(TAB_BAR, paneId, event.clientX);
		});
		// バーの外へ出たとき、挿入位置の表示を消す。子要素への移動では消さない
		TAB_BAR.addEventListener('dragleave', (event) => {
			// バーの中の子へ移っただけなら表示を残す
			if (event.relatedTarget instanceof Node && TAB_BAR.contains(event.relatedTarget)) return;
			this.ClearTabDropIndicators();
		});
		// タブバーへ落とされたタブを、その位置へ並べ替える
		TAB_BAR.addEventListener('drop', (event) => {
			event.preventDefault();
			event.stopPropagation();
			// 表示していた挿入位置。属性が無いときは NaN で、下ではマウス位置から取り直す
			const TARGET_INDEX = Number.parseInt(TAB_BAR.dataset.tabDropIndex ?? '', 10);
			this.ClearTabDropIndicators();
			// 移動元のタブとペインが両方あるときだけ並べ替える。どちらか一方が欠けても動かさない
			if (this.tabDragSourceId && this.tabDragSourcePaneId) {
				this.MoveOrReorderTab(this.tabDragSourceId, this.tabDragSourcePaneId, paneId, Number.isFinite(TARGET_INDEX) ? TARGET_INDEX : this.CalculateTabBarDropIndex(TAB_BAR, event.clientX, this.tabDragSourcePaneId === paneId ? this.tabDragSourceId : undefined));
			}
		});
		// タブバーの空きをダブルクリックしたとき、無題タブをこのペインに開く
		TAB_WRAP.addEventListener('dblclick', (event) => {
			this.HandleTabBarEmptyDoubleClick(event, paneId, TAB_BAR);
		});
		// このペインに空タブを足すボタン
		const ADD_BUTTON       = document.createElement('button');
		ADD_BUTTON.type        = 'button';
		ADD_BUTTON.tabIndex    = -1;
		ADD_BUTTON.className   = 'tms-mde-new-tab-button';
		ADD_BUTTON.textContent = '＋';
		ADD_BUTTON.setAttribute('aria-label', 'このペインに新規タブ');
		// 新規ボタンで、このペインを前面にして空タブを作る
		ADD_BUTTON.addEventListener('click', () => {
			this.activePaneId = paneId;
			void this.CreateNewTab();
		});
		TAB_WRAP.append(TAB_BAR, ADD_BUTTON);

		// エディタを載せる面。タブのドロップで分割先を示す
		const EDITOR_SURFACE     = document.createElement('div');
		EDITOR_SURFACE.className = 'tms-mde-pane-editor-surface';
		// タブを面の上へドラッグしたとき、分割する側を示す。タブのドラッグでなければ何もしない
		EDITOR_SURFACE.addEventListener('dragover', (event) => {
			// 移動元のタブとペインが両方無いドラッグは、分割表示にしない。どちらか一方が欠けてもしない
			if (!this.tabDragSourceId || !this.tabDragSourcePaneId) return;
			event.preventDefault();
			event.stopPropagation();
			// dataTransfer があるときだけ移動カーソルにする
			if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
			this.ClearTabDropIndicators();
			// 面のどの縁に近いか。分割方向と新ペインの側が決まる
			const PLACEMENT          = CalculatePaneDropPlacement(HOST.getBoundingClientRect(), event.clientX, event.clientY);
			HOST.dataset.tabDropZone = PLACEMENT.zone;
			EDITOR_SURFACE.classList.add('is-tab-drag-over');
		});
		// 面の外へ出たとき、分割の表示を消す。子要素への移動では消さない
		EDITOR_SURFACE.addEventListener('dragleave', (event) => {
			// 面の中の子へ移っただけなら表示を残す
			if (event.relatedTarget instanceof Node && EDITOR_SURFACE.contains(event.relatedTarget)) return;
			this.ClearTabDropIndicators();
		});
		// 面へ落とされたタブを、落とした側の新しいペインへ分ける
		EDITOR_SURFACE.addEventListener('drop', (event) => {
			// 移動元のタブとペインが両方無いときは分けない。どちらか一方が欠けても分けない
			if (!this.tabDragSourceId || !this.tabDragSourcePaneId) return;
			event.preventDefault();
			event.stopPropagation();
			// ドラッグ中のタブ。既に閉じられていれば undefined
			const SOURCE_TAB = this.tabs.find((entry) => entry.tabId === this.tabDragSourceId);
			// 落とした位置から決めた分割方向と新ペインの側
			const PLACEMENT  = CalculatePaneDropPlacement(HOST.getBoundingClientRect(), event.clientX, event.clientY);
			this.ClearTabDropIndicators();
			// タブが残っているときだけ新しいペインへ分ける
			if (SOURCE_TAB) this.SplitTabIntoNewPane(SOURCE_TAB, paneId, PLACEMENT, this.tabDragSourcePaneId);
		});
		HOST.append(TAB_WRAP, EDITOR_SURFACE);
		// このペインで選択中のタブ。選択が無ければ null
		const TAB = PANE.activeTabId ? this.tabs.find((entry) => entry.tabId === PANE.activeTabId) : null;
		// 選択中のタブがあるときだけエディタを載せる
		if (TAB) {
			// 保持している状態。無ければ本文から作り直す
			const STATE = PANE.editorStates.get(TAB.tabId) ?? this.CreatePaneEditorState(TAB, TAB.editorState.doc.toString(), PANE.viewModes.get(TAB.tabId) ?? TAB.viewMode);
			PANE.editorStates.set(TAB.tabId, STATE);
			this.MountPaneEditor(paneId, EDITOR_SURFACE, TAB, STATE);
		}
		return HOST;
	}

	/**
	 * ペインへEditorViewをマウントする
	 * @param paneId - マウント先のペイン
	 * @param host - EditorView を入れる要素
	 * @param tab - 表示するタブ
	 * @param state - そのペイン用のエディタ状態
	 */
	private MountPaneEditor(paneId: PaneId, host: HTMLElement, tab: TabRuntime, state: EditorState): void {
		// このペインに載せたエディタ。本文の変更は他ペインへ同期する
		const VIEW = MountEditorView(host, state, (transaction, sourceView) => this.DispatchEditorTransaction(transaction, sourceView));
		this.EDITOR_VIEWS.set(paneId, VIEW);
		this.ApplyDocumentContextToEditor(VIEW, tab.filePath);
		// このペインのエディタへフォーカスが移ったら、前面ペインを切り替える
		VIEW.dom.addEventListener('focusin', () => this.ActivatePane(paneId));
		this.BindNoteViewPosition(VIEW);
	}

	/**
	 * ペイン間で本文変更だけを同期する
	 * @param transaction - 同期元トランザクション
	 * @param sourceView - 同期元ビュー
	 */
	private DispatchEditorTransaction(transaction: Transaction, sourceView: EditorView): void {
		sourceView.update([transaction]);
		// 前面エディタの本文変更では、表メニューの活性も合わせる
		if (sourceView === this.editorView) this.SyncNativeTableMenuState();
		// 同期の再入か、本文が変わっていない変更では他ペインへ写さない。どちらか一方でも写さない
		if (this.synchronizingSplitTransaction || !transaction.docChanged) {
			return;
		}

		// 変更元のペイン ID。ビューが外れていれば null
		const SOURCE_PANE_ID = this.FindPaneId(sourceView);
		// 変更元の実行時ペイン。ID が無ければ null
		const SOURCE_PANE    = SOURCE_PANE_ID ? this.PANES.get(SOURCE_PANE_ID) : null;
		// 同期するタブ。選択が無ければ undefined
		const TAB_ID         = SOURCE_PANE?.activeTabId;
		// ペインか選択タブのどちらかが欠けても同期しない
		if (!SOURCE_PANE_ID || !TAB_ID) return;
		this.synchronizingSplitTransaction = true;
		try {
			this.PANES.forEach((pane, paneId) => {
				// 変更元自身か、同じタブを持たないペインは写さない。どちらか一方でも写さない
				if (paneId === SOURCE_PANE_ID || !pane.tabIds.includes(TAB_ID)) return;
				// そのペインで同じタブが前面なら、マウント済みビュー。裏なら null
				const TARGET_VIEW  = pane.activeTabId === TAB_ID ? this.EDITOR_VIEWS.get(paneId) : null;
				// 写し先の状態。ビューが無ければ保持している状態。どちらも無ければ undefined
				const TARGET_STATE = TARGET_VIEW?.state ?? pane.editorStates.get(TAB_ID);
				// 写し先の状態が無いペインは飛ばす
				if (!TARGET_STATE) return;
				// 同じ本文変更。適用できない差分なら null
				const SYNCHRONIZED = CreateSynchronizedTransaction(transaction, TARGET_STATE);
				// 適用できない差分は飛ばす
				if (!SYNCHRONIZED) return;
				// 前面ビューがあるときは画面へ反映する
				if (TARGET_VIEW) TARGET_VIEW.update([SYNCHRONIZED]);
				else pane.editorStates.set(TAB_ID, SYNCHRONIZED.state);
			});
		} finally {
			this.synchronizingSplitTransaction = false;
		}
	}

	/**
	 * アクティブペインを切り替える
	 * @param paneId - ペイン ID
	 */
	private ActivatePane(paneId: PaneId): void {
		// 切り替えるビュー。未マウントなら undefined
		const VIEW = this.EDITOR_VIEWS.get(paneId);
		// 切り替える実行時ペイン。無ければ undefined
		const PANE = this.PANES.get(paneId);
		// ビューか選択タブのどちらかが欠けても前面にはしない
		if (!VIEW || !PANE?.activeTabId) {
			return;
		}

		this.activePaneId = paneId;
		this.editorView   = VIEW;
		this.activeTabId  = PANE.activeTabId;
		this.EDITOR_HOST_ELEMENT.querySelectorAll<HTMLElement>('.tms-mde-editor-pane').forEach((pane) => {
			pane.classList.toggle('is-active', pane.dataset.paneId === paneId);
		});
		this.RenderTabBar();
		this.RefreshStatusBar();
		this.RenderOutline();
		void this.UpdateWindowTitle();
		this.SyncNativeTableMenuState();
	}

	/**
	 * 分割境界バーを生成する
	 * @param split - 分割の情報
	 * @param container - 境界バーを置く枠
	 * @returns 境界バー
	 */
	private CreateSplitDivider(split: PaneSplit, container: HTMLElement): HTMLElement {
		// 上下か左右か。キーとグリッドの向きに使う
		const DIRECTION   = split.direction;
		// ドラッグとキーで比率を変える境界
		const DIVIDER     = document.createElement('div');
		DIVIDER.className = 'tms-mde-split-divider';
		DIVIDER.tabIndex  = 0;
		DIVIDER.setAttribute('role', 'separator');
		DIVIDER.setAttribute('aria-label', DIRECTION === 'horizontal' ? '上下分割の境界' : '左右分割の境界');
		DIVIDER.setAttribute('aria-orientation', DIRECTION === 'horizontal' ? 'horizontal' : 'vertical');
		DIVIDER.setAttribute('aria-valuemin', '20');
		DIVIDER.setAttribute('aria-valuemax', '80');

		// 境界を押したとき、ドラッグを始め比率はまだ変えない
		DIVIDER.addEventListener('pointerdown', (event) => {
			event.preventDefault();
			DIVIDER.setPointerCapture(event.pointerId);
			DIVIDER.classList.add('is-dragging');
		});
		// キャプチャ中の移動だけで、分割比率をポインター位置へ合わせる
		DIVIDER.addEventListener('pointermove', (event) => {
			// この境界が押されていない移動では比率を変えない
			if (!DIVIDER.hasPointerCapture(event.pointerId)) {
				return;
			}
			this.UpdateSplitRatioFromPointer(split, container, event.clientX, event.clientY);
		});
		/**
		 * 境界バーのドラッグを終了する
		 * @param event - ポインターイベント
		 */
		const FINISH_DRAG = (event: PointerEvent): void => {
			// この境界がポインターを掴んでいるときだけ解放する
			if (DIVIDER.hasPointerCapture(event.pointerId)) {
				DIVIDER.releasePointerCapture(event.pointerId);
			}
			DIVIDER.classList.remove('is-dragging');
		};
		// ボタンを離したらドラッグ表示を終わらせる。比率は移動中に確定済み
		DIVIDER.addEventListener('pointerup', FINISH_DRAG);
		// ポインターが取り消されたら、ドラッグ表示だけ終わらせる。比率は移動中の値のまま
		DIVIDER.addEventListener('pointercancel', FINISH_DRAG);
		// 境界のダブルクリックで、比率を半分に戻す
		DIVIDER.addEventListener('dblclick', () => {
			this.paneLayout = UpdateSplitRatio(this.paneLayout, split.splitId, 0.5);
			this.ApplySplitRatio({ ...split, ratio: 0.5 }, container);
		});
		// 矢印キーで分割比率を 5% ずつ変える。左右分割と上下分割でキーの意味が違う
		DIVIDER.addEventListener('keydown', (event) => {
			// 比率を減らすキー。上下分割は上、左右分割は左
			const DECREASE_KEY = DIRECTION === 'horizontal' ? 'ArrowUp' : 'ArrowLeft';
			// 比率を増やすキー。上下分割は下、左右分割は右
			const INCREASE_KEY = DIRECTION === 'horizontal' ? 'ArrowDown' : 'ArrowRight';
			// 増減のどちらでもないキーでは比率を変えない
			if (event.key !== DECREASE_KEY && event.key !== INCREASE_KEY) {
				return;
			}
			event.preventDefault();
			// 一段の変化。減らすキーは -0.05、増やすキーは 0.05。単位は比率
			const DELTA     = event.key === DECREASE_KEY ? -0.05 : 0.05;
			// 0 から 1 の範囲へ収めた新しい比率
			const RATIO     = CalculateSplitRatio(split.ratio + DELTA, 0, 1);
			split.ratio     = RATIO;
			this.paneLayout = UpdateSplitRatio(this.paneLayout, split.splitId, RATIO);
			this.ApplySplitRatio(split, container);
		});
		return DIVIDER;
	}

	/**
	 * ポインター座標から分割比率を更新する
	 * @param split - 分割ノード
	 * @param container - 分割コンテナー
	 * @param clientX - X 座標
	 * @param clientY - Y 座標
	 */
	private UpdateSplitRatioFromPointer(split: PaneSplit, container: HTMLElement, clientX: number, clientY: number): void {
		// 分割コンテナーの画面上の矩形。単位は px
		const RECT      = container.getBoundingClientRect();
		// ポインター位置から 0 から 1 へ収めた比率。上下分割は Y、左右分割は X
		const RATIO     = split.direction === 'horizontal' ? CalculateSplitRatio(clientY, RECT.top, RECT.height) : CalculateSplitRatio(clientX, RECT.left, RECT.width);
		split.ratio     = RATIO;
		this.paneLayout = UpdateSplitRatio(this.paneLayout, split.splitId, RATIO);
		this.ApplySplitRatio(split, container);
	}

	/**
	 * 分割比率をレイアウトへ反映する
	 * @param split - 分割ノード
	 * @param container - 分割コンテナー
	 */
	private ApplySplitRatio(split: PaneSplit, container: HTMLElement): void {
		// 前側のトラック。単位は fr
		const PRIMARY   = `${split.ratio}fr`;
		// 後側のトラック。残りを fr で表す
		const SECONDARY = `${1 - split.ratio}fr`;
		// 上下分割は行の比率を変える。境界は 6px
		if (split.direction === 'horizontal') {
			container.style.gridTemplateColumns = 'minmax(0, 1fr)';
			container.style.gridTemplateRows    = `minmax(0, ${PRIMARY}) 6px minmax(0, ${SECONDARY})`;
		} else {
			container.style.gridTemplateColumns = `minmax(0, ${PRIMARY}) 6px minmax(0, ${SECONDARY})`;
			container.style.gridTemplateRows    = 'minmax(0, 1fr)';
		}

		// 比率を読み上げる境界。描画前なら null
		const DIVIDER = container.querySelector<HTMLElement>(':scope > .tms-mde-split-divider');
		DIVIDER?.setAttribute('aria-valuenow', String(Math.round(split.ratio * 100)));
	}

	// ----------------------------------------------
	// ノートの表示位置
	// ----------------------------------------------

	/**
	 * 画像解決用のドキュメント文脈をエディタへ反映する
	 * @param view - 対象ビュー
	 * @param filePath - ファイルパス
	 */
	private ApplyDocumentContextToEditor(view: EditorView, filePath: string | null): void {
		view.dispatch({
			effects: SET_DOCUMENT_CONTEXT_EFFECT.of({
				// 相対画像の基準パス。未保存は null
				filePath,
				// リモート画像を読むか。設定が無いときは読む
				loadRemoteImages: this.settings.loadRemoteImages ?? true
			})
		});
	}

	/**
	 * アクティブエディタ状態をタブへ反映する
	 * @param forceNoteViewCapture - 復元の途中でも表示位置を記録するか。省略時は false
	 */
	private PersistActiveEditorState(forceNoteViewCapture = false): void {
		this.EDITOR_VIEWS.forEach((view, paneId) => {
			// そのビューのペイン。外れていれば undefined
			const PANE   = this.PANES.get(paneId);
			// そのペインの選択タブ。未選択なら undefined
			const TAB_ID = PANE?.activeTabId;
			// ペインか選択タブのどちらかが欠けても状態は書き戻さない
			if (!PANE || !TAB_ID) return;
			PANE.editorStates.set(TAB_ID, view.state);
			// 選択中のタブ本体。閉じていれば undefined
			const TAB = this.tabs.find((entry) => entry.tabId === TAB_ID);
			// タブが残っているときだけ、共有の本文状態を更新する
			if (TAB) TAB.editorState = view.state;
		});
		this.CaptureMountedNoteViews(forceNoteViewCapture);
	}

	/**
	 * 起動時に受け取った表示位置をメモリへ載せる
	 * @param value - 保存ドキュメント
	 */
	private LoadNoteViewPositions(value: unknown): void {
		this.NOTE_VIEW_POSITIONS.Replace(NormalizeNoteViewPositionDocument(value));
		this.lastNoteViewPositionJson = JSON.stringify(this.NOTE_VIEW_POSITIONS.ToDocument());
	}

	/**
	 * マウント済みビューの表示位置を、準備ができたものだけ記録する
	 * アクティブペインを最後に書き、同じノートの位置はそちらを優先する
	 * @param force - 準備完了を待たず記録するか。省略時は false
	 */
	private CaptureMountedNoteViews(force = false): void {
		this.EDITOR_VIEWS.forEach((view, paneId) => {
			// 前面ペインは最後に記録する。同じノートの位置はそちらを優先する
			if (paneId === this.activePaneId) return;
			this.RememberNoteView(view, force);
		});
		// 前面のビュー。未マウントなら undefined
		const ACTIVE_VIEW = this.EDITOR_VIEWS.get(this.activePaneId);
		// 前面ビューがあるときだけ、最後にその位置を記録する
		if (ACTIVE_VIEW) this.RememberNoteView(ACTIVE_VIEW, force);
	}

	/**
	 * 表示位置の復元が終わるまで、先頭へのスクロールを保存しない
	 * @param view - エディタ
	 */
	private BindNoteViewPosition(view: EditorView): void {
		// このビューに保存されている表示位置。無ければ null
		const POSITION           = this.NoteViewPositionForView(view);
		/**
		 * スクロールのたびに表示位置を記録する
		 */
		const REMEMBER_ON_SCROLL = (): void => {
			this.ScheduleRememberNoteView(view);
		};
		// スクロールのたびに、次のフレームで表示位置を記録する
		view.scrollDOM.addEventListener('scroll', REMEMBER_ON_SCROLL, { passive: true });

		// 保存済み位置が無いビューは、すぐに計測してよい
		if (!POSITION) {
			this.NOTE_VIEW_CAPTURE_READY.add(view);
			this.ScheduleCaretSync(view, false);
			return;
		}

		/**
		 * 復元を終えたらキャレットを描き直して、以後のユーザー操作を記録できるようにする
		 * @param applied - 行高が揃った位置まで戻せたら true
		 */
		const FINISH_RESTORE = (applied: boolean): void => {
			/**
			 * 計測の外でキャレットを描き直す
			 */
			const FINISH_AFTER_FRAME = (): void => {
				// ビューが外れていたらキャレットは描き直さない
				if (!view.dom.isConnected) return;
				// 行高が揃う前の復元に失敗したときだけ、選択行を画面内へ入れる
				if (!applied) this.RevealSelectionLine(view);
				this.SyncMountedCaret(view);
				this.NOTE_VIEW_CAPTURE_READY.add(view);
			};
			window.requestAnimationFrame(FINISH_AFTER_FRAME);
		};
		// ペインDOMはこのメソッドの呼出し後にレイアウトへ接続される
		// 接続前に復元を始めると scrollDOM.isConnected が false になり、キャレット行表示へフォールバックしてしまう
		window.requestAnimationFrame(() => {
			// フレームまでにビューが外れていたら復元しない
			if (!view.dom.isConnected) return;
			RestoreNoteViewScroll(view, POSITION, FINISH_RESTORE);
		});
	}

	/**
	 * 描画後にキャレットを選択位置へ合わせ、アクティブペインなら入力できるようフォーカスする
	 * 行高が揃う前にフォーカスすると、DOM 選択が編集できない隙間に入り、キー入力が捨てられる
	 * @param view - エディタ
	 * @param bringSelectionIntoView - 表示位置へ戻せなかったとき、選択行を画面内へ入れる
	 */
	private ScheduleCaretSync(view: EditorView, bringSelectionIntoView: boolean): void {
		/**
		 * 計測の外でキャレットとフォーカスを合わせる
		 */
		const SYNC_AFTER_FRAME = (): void => {
			// ビューが外れていたらキャレットは合わせない
			if (!view.dom.isConnected) return;
			// 表示位置へ戻せなかったときだけ、選択行を画面内へ入れる
			if (bringSelectionIntoView) this.RevealSelectionLine(view);
			this.SyncMountedCaret(view);
		};
		window.requestAnimationFrame(SYNC_AFTER_FRAME);
	}

	/**
	 * 描画キャレットを選択位置へ合わせ、アクティブペインならフォーカスする
	 * @param view - エディタ
	 */
	private SyncMountedCaret(view: EditorView): void {
		// ビューが外れていたらキャレットは描き直さない
		if (!view.dom.isConnected) return;
		view.dispatch(CreateCaretRedrawSpec(view.state.selection));
		// 前面ペインのときだけ入力できるようフォーカスする
		if (this.EDITOR_VIEWS.get(this.activePaneId) === view) view.focus();
	}

	/**
	 * 選択行が画面外なら、その行の上端までスクロールする
	 * @param view - エディタ
	 */
	private RevealSelectionLine(view: EditorView): void {
		// 本文のスクロール領域
		const SCROLLER = view.scrollDOM;
		// 未接続か高さが 0 のときは、スクロール位置を計算できない。どちらか一方でも戻る
		if (!SCROLLER.isConnected || SCROLLER.clientHeight <= 0) return;
		// 選択位置の行ブロック。単位は px
		const BLOCK      = view.lineBlockAt(view.state.selection.main.head);
		// 今見えている上端。単位は px
		const TOP        = SCROLLER.scrollTop;
		// 今見えている下端。単位は px
		const BOTTOM     = TOP + SCROLLER.clientHeight;
		// スクロールできる最大値。単位は px。内容が短ければ 0
		const MAX_SCROLL = Math.max(0, SCROLLER.scrollHeight - SCROLLER.clientHeight);
		// 行がすでに画面内なら動かさない。上端と下端の 1px は境界の揺れとして画面内に含める
		if (BLOCK.bottom >= TOP + 1 && BLOCK.top <= BOTTOM - 1) return;
		SCROLLER.scrollTop = Math.min(MAX_SCROLL, Math.max(0, BLOCK.top));
	}

	/**
	 * ビューに対応する保存済み表示位置を返す
	 * @param view - エディタ
	 * @returns 無ければ null
	 */
	private NoteViewPositionForView(view: EditorView): NoteViewPosition | null {
		// このビューのタブ。外れていれば null
		const TAB = this.TabForView(view);
		// タブが無いビューの位置は保存しない
		if (!TAB) return null;
		// 保存済みファイルはパスをキーにする
		if (TAB.filePath) return this.NOTE_VIEW_POSITIONS.Get(TAB.filePath);
		return this.UNTITLED_NOTE_VIEW_POSITIONS.get(TAB.tabId) ?? null;
	}

	/**
	 * スクロールや選択の直後は、次のフレームで表示位置を記録する
	 * 同じターンで行位置を読むと、Ctrl+End の末尾補正より先に計測が走り、見積もり高さで止まってしまう
	 * @param view - エディタ
	 */
	private ScheduleRememberNoteView(view: EditorView): void {
		// 復元が終わるまでは、先頭へのスクロールを保存しない
		if (!this.NOTE_VIEW_CAPTURE_READY.has(view)) return;
		// 同じビューの記録が既に次のフレームへ予約済みなら重ねない
		if (this.NOTE_VIEW_REMEMBER_SCHEDULED.has(view)) return;
		this.NOTE_VIEW_REMEMBER_SCHEDULED.add(view);
		/**
		 * 描画後のビューポートから表示位置を記録する
		 */
		const REMEMBER_AFTER_FRAME = (): void => {
			this.NOTE_VIEW_REMEMBER_SCHEDULED.delete(view);
			this.RememberNoteView(view);
		};
		window.requestAnimationFrame(REMEMBER_AFTER_FRAME);
	}

	/**
	 * ビューの現在位置をノートへ記録する。復元中は無視する
	 * @param view - エディタ
	 * @param force - 復元中でも記録するか。省略時は false
	 */
	private RememberNoteView(view: EditorView, force = false): void {
		// 強制でなければ、復元中のビューは記録しない
		if (!force && !this.NOTE_VIEW_CAPTURE_READY.has(view)) return;
		// このビューのタブ。外れていれば null
		const TAB      = this.TabForView(view);
		// 今の表示位置。タブが無ければ null
		const POSITION = TAB ? CaptureNoteViewPosition(view) : null;
		// タブか位置のどちらかが欠けても記録しない
		if (!TAB || !POSITION) return;
		// 保存済みファイルはパスへ記録し、無題用の位置は消す
		if (TAB.filePath) {
			this.NOTE_VIEW_POSITIONS.Remember(TAB.filePath, POSITION);
			this.UNTITLED_NOTE_VIEW_POSITIONS.delete(TAB.tabId);
			this.ScheduleNoteViewPositionSave();
			return;
		}
		this.UNTITLED_NOTE_VIEW_POSITIONS.set(TAB.tabId, POSITION);
	}

	/**
	 * ビューが表示しているタブを返す
	 * @param view - エディタ
	 * @returns タブ
	 */
	private TabForView(view: EditorView): TabRuntime | null {
		// このビューのペイン ID。外れていれば null
		const PANE_ID = this.FindPaneId(view);
		// 実行時ペイン。ID が無ければ null
		const PANE    = PANE_ID ? this.PANES.get(PANE_ID) : null;
		// 選択中タブが無いペインのビューは対応付けない
		if (!PANE?.activeTabId) return null;
		return this.tabs.find((tab) => tab.tabId === PANE.activeTabId) ?? null;
	}

	/**
	 * 表示位置のディスク保存を少し遅らせる
	 */
	private ScheduleNoteViewPositionSave(): void {
		// 待ちがあるときだけ、前の保存予約を取り消す
		if (this.noteViewSaveTimer !== null) window.clearTimeout(this.noteViewSaveTimer);
		/**
		 * 遅延後に表示位置を保存する
		 */
		const SAVE_LATER = (): void => {
			this.noteViewSaveTimer = null;
			void this.FlushNoteViewPositions();
		};
		this.noteViewSaveTimer = window.setTimeout(SAVE_LATER, AppController.NOTE_VIEW_POSITION_SAVE_DELAY_MS);
	}

	/**
	 * 未保存の表示位置をディスクへ書く
	 */
	private FlushNoteViewPositions(): Promise<void> {
		// 遅延中の保存があれば、今すぐ止めてから最新を書く
		if (this.noteViewSaveTimer !== null) {
			window.clearTimeout(this.noteViewSaveTimer);
			this.noteViewSaveTimer = null;
		}
		/**
		 * 直前の保存の後に最新の表示位置を書く
		 */
		const SAVE_AFTER_CURRENT = (): Promise<void> => this.SaveNoteViewPositions();
		this.noteViewSaveChain   = this.noteViewSaveChain.then(SAVE_AFTER_CURRENT);
		return this.noteViewSaveChain;
	}

	/**
	 * メモリ上の表示位置を保存する。内容が同じなら書き込まない
	 */
	private async SaveNoteViewPositions(): Promise<void> {
		// 保存する表示位置。パスをキーにした文書
		const DOCUMENT      = this.NOTE_VIEW_POSITIONS.ToDocument();
		// 直前と比較する JSON。同じならディスクへ書かない
		const DOCUMENT_JSON = JSON.stringify(DOCUMENT);
		// 前回保存した内容と同じときは書き込まない
		if (DOCUMENT_JSON === this.lastNoteViewPositionJson) return;
		try {
			// 保存結果。失敗時は success が false
			const RESULT = await InvokeBridge<{ success: boolean; message?: string }>(BRIDGE_METHOD.noteViewPositionsSave, DOCUMENT as unknown as Record<string, unknown>);
			// シェルが失敗を返したときは、理由があればそれをログへ残して前回値は更新しない
			if (!RESULT.success) {
				void WriteLog('WARN', RESULT.message ?? 'Note view position save failed.');
				return;
			}
			this.lastNoteViewPositionJson = DOCUMENT_JSON;
		} catch (error) {
			void WriteLog('WARN', `Note view position save failed: ${this.FormatError(error)}`);
		}
	}

	// ----------------------------------------------
	// ステータス
	// ----------------------------------------------

	/**
	 * ステータスバーの表示倍率を更新する
	 * @param zoom - 倍率
	 */
	private UpdateUiZoomStatus(zoom: number): void {
		// 100% か。100% の表示はクリックで戻す対象にしない
		const IS_DEFAULT = zoom === 1;

		this.STATUS_ELEMENTS.zoom.textContent = FormatUiZoomPercent(zoom);
		this.STATUS_ELEMENTS.zoom.classList.toggle('tms-mde-status-static', IS_DEFAULT);
		this.STATUS_ELEMENTS.zoom.setAttribute('aria-label', IS_DEFAULT ? '表示倍率' : '表示倍率（クリックで100%に戻す）');
	}

	/**
	 * エディタ本文の表示倍率を反映する
	 */
	private ApplyEditorZoom(): void {
		// マウント済みエディタが無いときはフォントサイズを当てられない
		if (this.EDITOR_VIEWS.size === 0) {
			return;
		}

		// 倍率を掛けた本文フォント。単位は px
		const FONT_SIZE_PX = `${ComputeZoomedFontSize(this.settings.editorFontSize)}px`;

		this.EDITOR_VIEWS.forEach((view) => {
			view.dom.style.fontSize = FONT_SIZE_PX;
			view.dom.style.setProperty('--tms-mde-editor-font-size', FONT_SIZE_PX);
		});
	}

	/**
	 * ステータスバーを更新する
	 */
	private RefreshStatusBar(): void {
		// 状態を出すタブ。無ければステータスは空のまま
		const TAB = this.GetActiveTab();
		// タブかエディタのどちらかが欠けても、カーソル位置は出せない
		if (!TAB || !this.editorView) {
			return;
		}

		// 主選択。複数選択でもステータスは主範囲だけ
		const SELECTION  = this.editorView.state.selection.main;
		// キャレットがある行
		const LINE       = this.editorView.state.doc.lineAt(SELECTION.head);
		// 行内の列。1 始まり
		const COLUMN     = SELECTION.head - LINE.from + 1;
		// 文書の文字数。改行を含む
		const CHAR_COUNT = this.editorView.state.doc.length;

		this.STATUS_ELEMENTS.cursor.textContent    = `行 ${LINE.number}, 列 ${COLUMN}`;
		this.STATUS_ELEMENTS.charCount.textContent = `${CHAR_COUNT} 文字`;
		this.STATUS_ELEMENTS.encoding.textContent  = FormatEncodingLabel(TAB.encoding);
		this.STATUS_ELEMENTS.eol.textContent       = FormatEolLabel(TAB.eol, TAB.eolMixed);
		// このペインの表示モード。ペイン側が無ければタブの値
		const VIEW_MODE                            = this.PANES.get(this.activePaneId)?.viewModes.get(TAB.tabId) ?? TAB.viewMode;
		this.STATUS_ELEMENTS.viewMode.textContent  = VIEW_MODE === 'live-preview' ? 'ライブプレビュー' : 'ソース';
		this.STATUS_ELEMENTS.viewMode.classList.toggle('tms-mde-status-static', TAB.largeFile);

		this.STATUS_ELEMENTS.largeFile.hidden = !TAB.largeFile;
	}

	/**
	 * ウィンドウタイトルを更新する
	 */
	private async UpdateWindowTitle(): Promise<void> {
		// タイトルに出すタブ。無ければ変えない
		const TAB = this.GetActiveTab();
		// タブが無いときはウィンドウタイトルを更新しない
		if (!TAB) {
			return;
		}

		await InvokeBridge(BRIDGE_METHOD.windowSetTitle, {
			title: BuildWindowTitle(TAB.title, TAB.dirty, TAB.filePath)
		});
	}

	/**
	 * ドキュメント変更を処理する
	 * @param view - 変更元ビュー
	 */
	private HandleDocumentChange(view: EditorView): void {
		// 変更元のペイン ID。ビューが外れていれば null
		const PANE_ID = this.FindPaneId(view);
		// 変更元の実行時ペイン。ID が無ければ null
		const PANE    = PANE_ID ? this.PANES.get(PANE_ID) : null;
		// そのペインの選択タブ。未選択か閉じ済みなら null
		const TAB     = PANE?.activeTabId ? this.tabs.find((entry) => entry.tabId === PANE.activeTabId) : null;
		// タブ、ペイン、ペイン ID のどれか一つが欠けても変更は取り込まない
		if (!TAB || !PANE || !PANE_ID) {
			return;
		}

		// 変更前の状態。ペイン側が無ければタブの状態
		const PREVIOUS_STATE = PANE.editorStates.get(TAB.tabId) ?? TAB.editorState;
		// 変更前の本文。行末マップの差分に使う
		const PREVIOUS_CM6   = PREVIOUS_STATE.doc.toString();
		// 変更後の本文
		const CURRENT_TEXT   = view.state.doc.toString();
		PANE.editorStates.set(TAB.tabId, view.state);
		TAB.editorState = view.state;

		// 分割同期の再入では、未保存やアウトラインを二重に更新しない
		if (this.synchronizingSplitTransaction) {
			return;
		}

		// 変更前の行末マップ。今回の差分の基準
		const PREVIOUS_LINE_EOLS = TAB.lineEols;
		TAB.lineEols             = SyncLineEols(PREVIOUS_LINE_EOLS, PREVIOUS_CM6, CURRENT_TEXT, TAB.eol);
		TAB.dirty                = CURRENT_TEXT !== TAB.savedText;
		this.RenderTabBar();
		this.RefreshStatusBar();
		// 前面エディタの変更だけアウトラインを描き直す
		if (view === this.editorView) {
			this.RenderOutline();
		}
		void this.UpdateWindowTitle();

		// 本文だけの入力では装飾更新を dispatch しない。IME composition 中に
		// 行末ウィジェットを差し替えると、先頭のローマ字が確定・重複するため
		// 改行マーカーを出していて、行末マップが変わったときだけ後で反映する。どちらか一方が欠けても反映しない
		if (this.settings.showEolMarkers && TAB.lineEols !== PREVIOUS_LINE_EOLS) {
			// この時点の行末マップ。マイクロタスクまで保持する
			const LINE_EOLS = TAB.lineEols;
			// この時点のタブ ID。別タブへ移っていたら反映しない
			const TAB_ID    = TAB.tabId;
			queueMicrotask(() => {
				// マイクロタスク時点の前面タブ。閉じていれば null
				const ACTIVE = this.GetActiveTab();
				// 前面が無いか、別タブへ移っていたら行末マーカーは更新しない。どちらか一方でも更新しない
				if (!ACTIVE || ACTIVE.tabId !== TAB_ID) {
					return;
				}

				this.ApplyLineEolsToEditor(LINE_EOLS);
				this.PersistActiveEditorState();
			});
		}
	}

	/**
	 * EditorView に対応するペイン ID を取得する
	 * @param view - 対象ビュー
	 * @returns ペイン ID
	 */
	private FindPaneId(view: EditorView): PaneId | null {
		for (const [PANE_ID, MOUNTED_VIEW] of this.EDITOR_VIEWS) {
			// 同じビューを載せているペインが見つかったら、その ID を返す
			if (MOUNTED_VIEW === view) {
				return PANE_ID;
			}
		}
		return null;
	}

	/**
	 * 選択状態をペインへ保存し、アクティブペインのステータスを更新する
	 * @param view - 対象ビュー
	 */
	private HandleSelectionChange(view: EditorView): void {
		// 選択が変わったペイン ID。ビューが外れていれば null
		const PANE_ID = this.FindPaneId(view);
		// その実行時ペイン。ID が無ければ null
		const PANE    = PANE_ID ? this.PANES.get(PANE_ID) : null;
		// そのペインの選択タブ。未選択か閉じ済みなら null
		const TAB     = PANE?.activeTabId ? this.tabs.find((entry) => entry.tabId === PANE.activeTabId) : null;
		// タブ、ペイン、ペイン ID のどれか一つが欠けても選択は保存しない
		if (!TAB || !PANE || !PANE_ID) {
			return;
		}

		PANE.editorStates.set(TAB.tabId, view.state);
		TAB.editorState = view.state;
		this.ScheduleRememberNoteView(view);
		// 前面エディタの選択だけ、ステータスとアウトラインの強調を更新する
		if (view === this.editorView) {
			this.RefreshStatusBar();
			this.UpdateOutlineActiveItem();
		}
	}

	// ----------------------------------------------
	// アウトライン
	// ----------------------------------------------

	/** アウトラインパネルの表示 / 非表示を切り替える */
	private ToggleOutline(): void {
		this.SetOutlineVisible(!this.outlineVisible);
	}

	/**
	 * アウトラインパネルの表示状態を切り替える
	 * @param visible - 表示するなら true
	 */
	private SetOutlineVisible(visible: boolean): void {
		this.outlineVisible               = visible;
		this.OUTLINE_PANEL_ELEMENT.hidden = !visible;
		// 表示するときだけ見出しを描き直す。隠すときは DOM を残す
		if (visible) this.RenderOutline();
	}

	/** アクティブペインの見出し一覧を描画する */
	private RenderOutline(): void {
		// パネルが隠れているときは見出しを集めない
		if (!this.outlineVisible) return;

		this.outlineItems = this.editorView ? CollectOutlineItems(this.editorView.state) : [];
		// インデント付きの見出し木。見出しが無ければ空
		const TREE        = BuildOutlineTree(this.outlineItems);
		this.PruneOutlineCollapsedFroms(TREE);
		this.OUTLINE_LIST_ELEMENT.innerHTML = '';
		this.OUTLINE_EMPTY_ELEMENT.hidden   = this.outlineItems.length > 0;
		this.OUTLINE_LIST_ELEMENT.hidden    = this.outlineItems.length === 0;

		for (const NODE of TREE) {
			this.OUTLINE_LIST_ELEMENT.appendChild(this.CreateOutlineNodeElement(NODE));
		}

		this.UpdateOutlineActiveItem();
	}

	/**
	 * アウトラインの1見出しと子孫を描画する
	 * @param node - ノード
	 * @returns ノード要素
	 */
	private CreateOutlineNodeElement(node: OutlineTreeNode): HTMLElement {
		// 見出し1件の枠
		const WRAP     = document.createElement('div');
		WRAP.className = 'tms-mde-outline-node';
		// 開閉ボタンと見出しボタンを並べる行
		const ROW      = document.createElement('div');
		ROW.className  = 'tms-mde-outline-row';
		ROW.style.setProperty('--tms-mde-outline-level', String(node.item.level));
		// 子見出しがあるか
		const HAS_CHILDREN = node.children.length > 0;
		// 子があり、その見出し位置が折りたたみ集合に入っているか
		const COLLAPSED    = HAS_CHILDREN && this.outlineCollapsedFroms.has(node.item.from);

		// 子がある見出しだけ開閉ボタンを出す
		if (HAS_CHILDREN) {
			// 子の開閉ボタン
			const TWIST       = document.createElement('button');
			TWIST.type        = 'button';
			TWIST.className   = 'tms-mde-outline-twist';
			TWIST.textContent = COLLAPSED ? '▶' : '▼';
			TWIST.setAttribute('aria-expanded', COLLAPSED ? 'false' : 'true');
			TWIST.setAttribute('aria-label', COLLAPSED ? '展開' : '折りたたむ');
			// 開閉ボタンを押してもエディタのフォーカスを奪わない
			TWIST.addEventListener('mousedown', PreserveEditorFocusOnOutlineMouseDown);
			// 開閉ボタンで、その見出しの子だけを開閉する。見出しへのジャンプはしない
			TWIST.addEventListener('click', (event) => {
				event.stopPropagation();
				this.ToggleOutlineFold(node.item.from);
			});
			ROW.appendChild(TWIST);
		} else {
			// 子が無い見出しの空き。開閉ボタンと同じ幅を取る
			const SPACER     = document.createElement('span');
			SPACER.className = 'tms-mde-outline-twist is-leaf';
			SPACER.setAttribute('aria-hidden', 'true');
			ROW.appendChild(SPACER);
		}

		// 見出しへジャンプするボタン
		const BUTTON                = document.createElement('button');
		BUTTON.type                 = 'button';
		BUTTON.className            = 'tms-mde-outline-item';
		BUTTON.textContent          = node.item.title;
		BUTTON.title                = node.item.title;
		BUTTON.dataset.outlineIndex = String(node.index);
		// 見出しを押してもエディタのフォーカスを奪わない
		BUTTON.addEventListener('mousedown', PreserveEditorFocusOnOutlineMouseDown);
		// 見出しのクリックで、その位置へキャレットを移す
		BUTTON.addEventListener('click', () => this.JumpToOutlineItem(node.item));
		ROW.appendChild(BUTTON);
		WRAP.appendChild(ROW);

		// 子がある見出しだけ、折りたたみできる子リストを足す
		if (HAS_CHILDREN) {
			// 子見出しを入れる枠。折りたたみ中は隠す
			const CHILDREN     = document.createElement('div');
			CHILDREN.className = 'tms-mde-outline-children';
			CHILDREN.hidden    = COLLAPSED;
			for (const CHILD of node.children) {
				CHILDREN.appendChild(this.CreateOutlineNodeElement(CHILD));
			}
			WRAP.appendChild(CHILDREN);
		}

		return WRAP;
	}

	/**
	 * 存在しなくなった折りたたみ位置を捨てる
	 * @param tree - 現在のツリー
	 */
	private PruneOutlineCollapsedFroms(tree: OutlineTreeNode[]): void {
		// 今の木で折りたためる見出し位置。消えた位置は捨てる
		const VALID = new Set(CollectFoldableOutlineFroms(tree));
		for (const FROM of [...this.outlineCollapsedFroms]) {
			// 今の木に無い位置は折りたたみ集合から外す
			if (!VALID.has(FROM)) this.outlineCollapsedFroms.delete(FROM);
		}
	}

	/**
	 * 子を持つ見出しの開閉を切り替える
	 * @param from - 見出し位置
	 */
	private ToggleOutlineFold(from: number): void {
		// 折りたたみ中なら開く。開いているときは下の else で閉じる
		if (this.outlineCollapsedFroms.has(from)) this.outlineCollapsedFroms.delete(from);
		else this.outlineCollapsedFroms.add(from);
		this.RenderOutline();
	}

	/** アウトラインをすべて展開する */
	private ExpandAllOutline(): void {
		this.outlineCollapsedFroms.clear();
		this.RenderOutline();
	}

	/** 子を持つ見出しをすべて折りたたむ。子自身の開閉状態は維持する */
	private CollapseAllOutline(): void {
		this.outlineItems          = this.editorView ? CollectOutlineItems(this.editorView.state) : [];
		this.outlineCollapsedFroms = new Set(CollectFoldableOutlineFroms(BuildOutlineTree(this.outlineItems)));
		this.RenderOutline();
	}

	/** キャレット位置に対応する見出しを強調し、アウトラインの表示範囲へ収める */
	private UpdateOutlineActiveItem(): void {
		// パネルが隠れているか、エディタが無いときは強調しない。どちらか一方でも戻る
		if (!this.outlineVisible || !this.editorView) return;

		// キャレットが属する見出しの添字。どの見出しより前なら -1
		const ACTIVE_INDEX = FindActiveOutlineItemIndex(this.outlineItems, this.editorView.state.selection.main.head);
		// 祖先を開いたので、リストを描き直す必要があるか
		let expanded       = false;
		for (const FROM of CollectOutlineAncestorFroms(this.outlineItems, ACTIVE_INDEX)) {
			expanded = this.outlineCollapsedFroms.delete(FROM) || expanded;
		}
		// 祖先を開いたときは、描き直した側で強調まで行う
		if (expanded) {
			this.RenderOutline();
			return;
		}

		this.OUTLINE_LIST_ELEMENT.querySelectorAll<HTMLElement>('.tms-mde-outline-item').forEach((element) => {
			// キャレットの見出しか。添字が一致しない項目は false
			const ACTIVE = Number(element.dataset.outlineIndex) === ACTIVE_INDEX;
			element.classList.toggle('is-active', ACTIVE);
			// 現在位置の見出しだけ aria-current を付ける
			if (ACTIVE) {
				element.setAttribute('aria-current', 'location');
			} else {
				element.removeAttribute('aria-current');
			}
		});
		// 強調する見出し要素。添字が無ければ null
		const ACTIVE_ELEMENT = this.OUTLINE_LIST_ELEMENT.querySelector<HTMLElement>(`.tms-mde-outline-item[data-outline-index="${ACTIVE_INDEX}"]`);
		// 対応する見出しがリストに無いときはスクロールしない
		if (!ACTIVE_ELEMENT) return;

		// 見出しの画面上の矩形。単位は px
		const ITEM_RECT         = ACTIVE_ELEMENT.getBoundingClientRect();
		// リストの画面上の矩形。単位は px
		const VIEWPORT_RECT     = this.OUTLINE_LIST_ELEMENT.getBoundingClientRect();
		// 見出しがリスト内に収まるスクロール位置。単位は px
		const TARGET_SCROLL_TOP = ComputeOutlineListScrollTop({
			// 見出しの上端
			itemTop: ITEM_RECT.top,
			// 見出しの下端
			itemBottom: ITEM_RECT.bottom,
			// リストの上端
			viewportTop: VIEWPORT_RECT.top,
			// リストの下端
			viewportBottom: VIEWPORT_RECT.bottom,
			// 今のスクロール位置
			scrollTop: this.OUTLINE_LIST_ELEMENT.scrollTop,
			// スクロールできる最大値。内容が短ければ 0
			maxScrollTop: Math.max(0, this.OUTLINE_LIST_ELEMENT.scrollHeight - this.OUTLINE_LIST_ELEMENT.clientHeight)
		});
		this.OUTLINE_LIST_ELEMENT.scrollTo({ top: TARGET_SCROLL_TOP });
	}

	/**
	 * 選択した見出しへキャレットを移動する。スクロールは補正プラグインが行う
	 * @param item - 移動先の見出し
	 */
	private JumpToOutlineItem(item: OutlineItem): void {
		// エディタが無いときは見出しへ移動できない
		if (!this.editorView) return;

		ExpandHeadingAt(this.editorView, item.from);
		JumpToOutlineItem(this.editorView, item);
	}

	// ----------------------------------------------
	// タブの実行時モデル
	// ----------------------------------------------

	/**
	 * 追加ペイン用の EditorState を生成する
	 * @param tab - 対象タブ
	 * @param text - 初期本文
	 * @param viewMode - 初期表示モード
	 * @returns エディタ状態
	 */
	private CreatePaneEditorState(tab: TabRuntime, text: string, viewMode: ViewMode): EditorState {
		// 共有する選択。新しいペインも同じ位置から開く
		const SELECTION = tab.editorState.selection.main;
		// 追加ペインのエディタ状態。本文と折りたたみはタブ側を引き継ぐ
		return CreateEditorState({
			// 初期本文
			text,
			// 今の設定
			settings: this.settings,
			// そのペインの表示モード
			viewMode,
			// 相対画像の基準パス。未保存は null
			filePath: tab.filePath,
			// 行ごとの改行
			lineEols: tab.lineEols,
			// コンパイル済みの装飾規則
			customDecorations: this.customDecorationRules,
			// 主選択の両端。単位は文書位置
			selection: { anchor: SELECTION.anchor, head: SELECTION.head },
			// 折りたたまれている見出し位置。無ければ空
			collapsedHeadingFroms: GetCollapsedHeadingFroms(tab.editorState),
			/** 本文変更を処理する */
			OnDocChange: (view) => this.HandleDocumentChange(view),
			/** 選択変更を処理する */
			OnSelectionChange: (view) => this.HandleSelectionChange(view),
			/** 折りたたみ状態の変更を表示位置履歴へ保存する */
			OnFoldChange: (view) => this.ScheduleRememberNoteView(view),
			/** 貼り付けを処理する */
			OnPaste: (event, view) => this.HandleEditorPaste(event, view)
		});
	}

	/**
	 * 既存 EditorState を新しい設定で再構成する
	 * @param tab - 対象タブ
	 * @param state - 現在の状態
	 * @param viewMode - ペインの表示モード
	 * @returns 再構成後の状態
	 */
	private ReconfigurePaneEditorState(tab: TabRuntime, state: EditorState, viewMode: ViewMode): EditorState {
		return ReconfigureEditorState(state, {
			// 今の本文
			text: state.doc.toString(),
			// 今の設定
			settings: this.settings,
			// そのペインの表示モード
			viewMode,
			// 相対画像の基準パス。未保存は null
			filePath: tab.filePath,
			// 行ごとの改行
			lineEols: tab.lineEols,
			// コンパイル済みの装飾規則
			customDecorations: this.customDecorationRules,
			/** 本文変更を処理する */
			OnDocChange: (view) => this.HandleDocumentChange(view),
			/** 選択変更を処理する */
			OnSelectionChange: (view) => this.HandleSelectionChange(view),
			/** 折りたたみ状態の変更を表示位置履歴へ保存する */
			OnFoldChange: (view) => this.ScheduleRememberNoteView(view),
			/** 貼り付けを処理する */
			OnPaste: (event, view) => this.HandleEditorPaste(event, view)
		});
	}

	/**
	 * タブランタイムを生成する
	 * @param options - 生成オプション
	 * @returns タブ
	 */
	private CreateTabRuntime(options: { filePath: string | null; text: string; encoding: EncodingKind; eol: EolKind; eolMixed: boolean; largeFile: boolean; viewMode: ViewMode; lineEols: Array<EolKind | null> }): TabRuntime {
		// 新しいタブ ID
		const TAB_ID       = crypto.randomUUID();
		// 同じパスに保存されている表示位置。未保存か未記録なら null
		const SAVED_VIEW   = options.filePath ? this.NOTE_VIEW_POSITIONS.Get(options.filePath) : null;
		// タブを開いたときのエディタ状態。保存位置があれば選択と折りたたみを戻す
		const EDITOR_STATE = CreateEditorState({
			// 開く本文
			text: options.text,
			// 今の設定
			settings: this.settings,
			// 初期の表示モード
			viewMode: options.viewMode,
			// 相対画像の基準パス。未保存は null
			filePath: options.filePath,
			// 行ごとの改行
			lineEols: options.lineEols,
			// コンパイル済みの装飾規則
			customDecorations: this.customDecorationRules,
			// 保存位置から戻す選択。記録が無ければエディタの既定
			selection: SAVED_VIEW ? SelectionFromNoteViewPosition(SAVED_VIEW, options.text.length) : undefined,
			// 旧バージョンで保存された折りたたみの文書位置。記録し直したノートでは空。記録が無ければ undefined
			collapsedHeadingFroms: SAVED_VIEW?.collapsedHeadingFroms,
			// 保存されていた折りたたみ見出しのレベルと文言。外部で本文が変わっても同じ見出しを畳む。記録が無ければ undefined
			collapsedHeadings: SAVED_VIEW?.collapsedHeadings,
			/**
			 * ドキュメント変更時
			 */
			OnDocChange: (view) => {
				this.HandleDocumentChange(view);
			},
			/**
			 * 選択変更時
			 */
			OnSelectionChange: (view) => {
				this.HandleSelectionChange(view);
			},
			/** 折りたたみ状態の変更を表示位置履歴へ保存する */
			OnFoldChange: (view) => this.ScheduleRememberNoteView(view),
			/**
			 * 貼り付け時
			 */
			OnPaste: (event, view) => this.HandleEditorPaste(event, view)
		});

		// 生成したタブ。未保存で、本文は開いたときの文字列
		return {
			// タブ ID
			tabId: TAB_ID,
			// パスか無題から作る題名
			title: BuildTabTitle(options.filePath),
			// 保存済みパス。未保存は null
			filePath: options.filePath,
			// 保存に使う文字コード
			encoding: options.encoding,
			// 代表の改行
			eol: options.eol,
			// 行ごとに改行が混在しているか
			eolMixed: options.eolMixed,
			// 開いた直後は保存済み
			dirty: false,
			// 未保存比較の基準になる本文
			savedText: options.text,
			// 初期の表示モード
			viewMode: options.viewMode,
			// 大きいファイルとしてソース固定か
			largeFile: options.largeFile,
			// 行ごとの改行
			lineEols: options.lineEols,
			// 開いたときのエディタ状態
			editorState: EDITOR_STATE
		};
	}

	/**
	 * アクティブタブを取得する
	 * @returns タブ
	 */
	private GetActiveTab(): TabRuntime | null {
		// 選択中タブが無いときは null
		if (!this.activeTabId) {
			return null;
		}

		return this.tabs.find((tab) => tab.tabId === this.activeTabId) ?? null;
	}

	/**
	 * タブをペインへ登録し、ペイン固有の表示状態を初期化する
	 * @param tab - 登録するタブ
	 * @param paneId - 登録先のペイン
	 */
	private AddTabToPane(tab: TabRuntime, paneId: PaneId): void {
		// 登録先のペイン。無ければ何もしない
		const PANE = this.PANES.get(paneId);
		// ペインが無いときはタブを登録できない
		if (!PANE) return;
		// 同じタブが並びにあるときは追加しない
		if (!PANE.tabIds.includes(tab.tabId)) PANE.tabIds.push(tab.tabId);
		// エディタ状態が無いときだけ、本文から作る
		if (!PANE.editorStates.has(tab.tabId)) PANE.editorStates.set(tab.tabId, this.CreatePaneEditorState(tab, tab.editorState.doc.toString(), tab.viewMode));
		// 表示モードが無いときだけ、タブの値を入れる
		if (!PANE.viewModes.has(tab.tabId)) PANE.viewModes.set(tab.tabId, tab.viewMode);
	}

	/**
	 * 同じ文書を表示する全ペインへ本文置換を反映する
	 * @param tab - 本文を置き換えるタブ
	 * @param text - 新しい本文。改行は LF
	 */
	private ReplaceTabText(tab: TabRuntime, text: string): void {
		this.PANES.forEach((pane, paneId) => {
			// そのタブを持たないペインは本文を置き換えない
			if (!pane.tabIds.includes(tab.tabId)) return;
			// そのペインでタブが前面ならマウント済みビュー。裏なら null
			const VIEW = pane.activeTabId === tab.tabId ? this.EDITOR_VIEWS.get(paneId) : null;
			// 画面に出ているビューは、表示ごと本文を置き換える
			if (VIEW) {
				ReplaceEditorText(VIEW, text);
				pane.editorStates.set(tab.tabId, VIEW.state);
				return;
			}
			// 裏に保持している状態。無ければ undefined
			const STATE = pane.editorStates.get(tab.tabId);
			// 保持状態があるときだけ、履歴に残さず本文を置き換える。全文の置換で消える折りたたみは、同じ文言の見出しへ戻す
			if (STATE)
				pane.editorStates.set(
					tab.tabId,
					RestoreCollapsedHeadingKeys(
						STATE.update({
							// 文書全体を新しい本文へ置き換える。from と to は文書位置、insert は置換後の文字列
							changes: { from: 0, to: STATE.doc.length, insert: text },
							// 再読込なのでアンドゥ履歴には残さない
							annotations: Transaction.addToHistory.of(false)
						}).state,
						GetCollapsedHeadingKeys(STATE)
					)
				);
		});
		// タブ本体の置き換える前の折りたたみ。全文の置換で消えるため、見出しの文言で覚えておく
		const COLLAPSED = GetCollapsedHeadingKeys(tab.editorState);
		// タブ本体の本文も、履歴に残さず同じ文字列へ置き換え、同じ文言の見出しを折りたたみ直す
		tab.editorState = RestoreCollapsedHeadingKeys(
			tab.editorState.update({
				// 文書全体を新しい本文へ置き換える。from と to は文書位置、insert は置換後の文字列
				changes: { from: 0, to: tab.editorState.doc.length, insert: text },
				// 再読込なのでアンドゥ履歴には残さない
				annotations: Transaction.addToHistory.of(false)
			}).state,
			COLLAPSED
		);
	}

	/**
	 * 指定タブを含む先頭のペインを返す
	 * @param tabId - 探すタブ ID
	 * @returns そのタブを含む最初のペイン。無いときは null
	 */
	private FindPaneContainingTab(tabId: string): PaneId | null {
		for (const [PANE_ID, PANE] of this.PANES) {
			// そのタブを含む最初のペインが見つかったら ID を返す
			if (PANE.tabIds.includes(tabId)) return PANE_ID;
		}
		return null;
	}

	/** 単一ペイン状態へ戻す */
	private ResetPaneLayout(): void {
		this.EDITOR_VIEWS.forEach((view) => view.destroy());
		this.EDITOR_VIEWS.clear();
		this.PANES.clear();
		this.paneLayout   = CreatePaneLayout(AppController.INITIAL_PANE_ID);
		this.activePaneId = AppController.INITIAL_PANE_ID;
		this.activeTabId  = null;
		this.PANES.set(AppController.INITIAL_PANE_ID, {
			// 初期ペイン ID
			paneId: AppController.INITIAL_PANE_ID,
			// タブは空から始める
			tabIds: [],
			// 選択中タブは無い
			activeTabId: null,
			// エディタ状態は空
			editorStates: new Map(),
			// 表示モードは空
			viewModes: new Map(),
			// 選択履歴は空
			recentTabIds: []
		});
	}

	/**
	 * 既定文字コードを解決する
	 * @param value - 設定値
	 * @returns 文字コード
	 */
	private ParseDefaultEncoding(value: string): EncodingKind {
		// BOM 付き UTF-8 の別名は、どちらも同じ文字コードへ揃える
		if (value === 'utf8Bom' || value === 'utf-8(bom)') {
			return 'utf8Bom';
		}

		// 設定が cp932 のときだけ Shift_JIS 系にする
		if (value === 'cp932') {
			return 'cp932';
		}

		return 'utf8';
	}

	/**
	 * 既定改行コードを解決する
	 * @param value - 設定値
	 * @returns 改行コード
	 */
	private ParseDefaultEol(value: string): EolKind {
		return value === 'lf' ? 'lf' : 'crlf';
	}

	/**
	 * エラーを整形する
	 * @param error - エラー
	 * @returns メッセージ
	 */
	private FormatError(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}
}

// ----------------------------------------------
// メニュー操作の変換
// ----------------------------------------------

/**
 * 右クリックの配置コマンドを文書変更へ変換する
 * @param action - コマンドID
 * @returns 水平または垂直の配置。配置コマンドでなければ null
 */
function TableAlignPatchFromAction(action: string): TableAlignPatch | null {
	// 左揃え
	if (action === 'alignTableCellLeft') {
		return { align: 'left' };
	}

	// 中央揃え
	if (action === 'alignTableCellCenter') {
		return { align: 'center' };
	}

	// 右揃え
	if (action === 'alignTableCellRight') {
		return { align: 'right' };
	}

	// 上揃え
	if (action === 'valignTableCellTop') {
		return { valign: 'top' };
	}

	// 上下中央
	if (action === 'valignTableCellMiddle') {
		return { valign: 'middle' };
	}

	// 下揃え
	if (action === 'valignTableCellBottom') {
		return { valign: 'bottom' };
	}

	return null;
}

/**
 * 右クリックの列の揃えコマンドを、列の横位置へ変換する
 * @param action - メニュー項目の ID
 * @returns 列の横位置。列の揃えコマンドでなければ null
 */
function TableColumnAlignFromAction(action: string): CellAlign | null {
	// 列を左詰めにする
	if (action === 'alignTableColumnLeft') {
		return 'left';
	}

	// 列を中央揃えにする
	if (action === 'alignTableColumnCenter') {
		return 'center';
	}

	// 列を右詰めにする
	if (action === 'alignTableColumnRight') {
		return 'right';
	}

	return null;
}

/**
 * 右クリック時点の表対象から、列の横位置を書く列範囲を決める
 * 列選択があればその列、無ければセル範囲がまたぐ列にする。行選択のときは対象にしない
 * @param structure - 右クリック時点の行・列選択。無ければ null か undefined
 * @param merge - 右クリック時点のセル範囲。無ければ null か undefined
 * @returns 表と列範囲。行選択中か、どちらの対象も無ければ null
 */
function TableColumnAlignTargetFromSnapshots(structure: TableStructureMenuSnapshot | null | undefined, merge: TableMergeMenuSnapshot | null | undefined): TableColumnAlignTarget | null {
	// 列選択のときは、選んだ列をそのまま使う
	if (structure?.axis === 'column') {
		// 選んだ列の範囲
		return {
			// 表の開始
			tableFrom: structure.tableFrom,
			// 選んだ左端の列
			startColumn: structure.start,
			// 選んだ右端の列
			endColumn: structure.end
		};
	}

	// 行選択のとき、またはセル範囲が無いときは列の対象にしない。どちらか一方でも null
	if (structure || !merge) {
		return null;
	}

	// セル範囲がまたぐ列
	return {
		// 表の開始
		tableFrom: merge.tableFrom,
		// セル範囲の左端の列
		startColumn: merge.rect.startColumn,
		// セル範囲の右端の列
		endColumn: merge.rect.endColumn
	};
}

/**
 * 右クリックの表構造コマンドを、行や列の操作へ変換する
 * 配置コマンドは対象外
 * @param action - メニュー項目の ID
 * @returns 挿入、削除、移動のいずれか。配置コマンドのときは null
 */
function TableStructureActionFromContextMenu(action: string): TableStructureAction | null {
	// 行か列を、対象の前へ挿入する。どちらでもない操作はこの分岐に入らない
	if (action === 'insertTableRowsBefore' || action === 'insertTableColumnsBefore') return 'insert-before';
	// 行か列を、対象の後へ挿入する。どちらでもない操作はこの分岐に入らない
	if (action === 'insertTableRowsAfter' || action === 'insertTableColumnsAfter') return 'insert-after';
	// 行か列を削除する。どちらでもない操作はこの分岐に入らない
	if (action === 'deleteTableRows' || action === 'deleteTableColumns') return 'delete';
	// 行は上、列は左へ移動する。どちらでもない操作はこの分岐に入らない
	if (action === 'moveTableRowsUp' || action === 'moveTableColumnsLeft') return 'move-previous';
	// 行は下、列は右へ移動する。どちらでもない操作はこの分岐に入らない
	if (action === 'moveTableRowsDown' || action === 'moveTableColumnsRight') return 'move-next';
	return null;
}

/**
 * エクスポート既定ファイル名を作る
 * @param tab - タブ
 * @param ext - 拡張子
 * @returns 拡張子を付けたファイル名。使えない文字はアンダースコア
 */
function SuggestedExportFileName(tab: TabRuntime, ext: 'html' | 'pdf'): string {
	// パスから拡張子を除いたファイル名。未保存は空文字
	const FROM_PATH = tab.filePath ? tab.filePath.replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '') : '';
	// 使えない文字を除いた基幹名。パスも題名も空なら「無題」
	const BASE      = (FROM_PATH || tab.title || '無題').replace(/[\\/:*?"<>|]/g, '_').trim() || '無題';
	return `${BASE}.${ext}`;
}

/**
 * エクスポートに使うテーマを解決する
 * @param theme - 設定値
 * @returns 明暗の確定値。system は OS の配色
 */
function ResolveExportTheme(theme: string): 'light' | 'dark' {
	// 設定が dark のときは暗いテーマで書き出す
	if (theme === 'dark') {
		return 'dark';
	}

	// 設定が light のときは明るいテーマで書き出す
	if (theme === 'light') {
		return 'light';
	}

	return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
