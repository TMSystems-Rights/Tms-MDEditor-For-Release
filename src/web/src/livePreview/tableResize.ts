/**
 * 表の列幅と行高のドラッグ結果をプロセス内に覚え、DOM の幅へ反映する
 * ノートへの書き戻しは onPersist に任せ、このファイルは表示中のレイアウトだけを持つ
 * @file
 */
export type TableResizeHit = {
	/** col は列境界、row は行境界 */
	kind: 'col' | 'row';
	/** 動かした境界の番号。0 始まり */
	index: number;
};

/** ドラッグ中に覚える列幅と行高。未設定の軸はプロパティを置かない */
export type TableLayout = {
	/** 列幅（px）。未設定ならプロパティ自体が無い */
	widths?: number[];
	/** 行高（px）。未設定ならプロパティ自体が無い */
	heights?: number[];
};

/** 描画済みセルの、列位置と横幅 */
export type TableCellBox = {
	/** セルの開始列。0 始まり */
	column: number;
	/** セルが占める列数。1 以上 */
	colspan: number;
	/** セルの左端。スクロール領域内の px */
	left: number;
	/** セルの幅（px） */
	width: number;
};

/** 表リサイズを始めるときのレイアウトと、保存の受け口 */
export type TableResizeOptions = {
	/** 開始時の列幅と行高。未指定なら DOM から測る */
	layout?: TableLayout;
	/** ドラッグ確定時にレイアウトを受け取る。省略なら保存しない */
	onPersist?: (layout: TableLayout, hit: TableResizeHit) => void;
};

// ----------------------------------------------
// 寸法の下限
// ----------------------------------------------
/** 列幅の下限（px）。これより細いドラッグはここまで戻す */
const MIN_COLUMN_WIDTH = 32;
/** 行高の下限（px）。これより低いドラッグはここまで戻す */
const MIN_ROW_HEIGHT   = 24;

/** 表が横にはみ出したときに枠へ付けるクラス */
const TABLE_HORIZONTAL_OVERFLOW_CLASS        = 'cm-md-table-horizontal-overflow';
/** 横はみ出しとみなす余裕（px）。1px 以内は誤差として無視する */
const TABLE_HORIZONTAL_OVERFLOW_TOLERANCE_PX = 1;
/** 表が縦にはみ出したときに枠へ付けるクラス */
const TABLE_VERTICAL_OVERFLOW_CLASS          = 'cm-md-table-vertical-overflow';
/** 縦はみ出しとみなす余裕（px）。1px 以内は誤差として無視する */
const TABLE_VERTICAL_OVERFLOW_TOLERANCE_PX   = 1;
/** フォーカスで先頭へ戻ったとみなす移動量（px）。セルを少し見せる調整より大きい */
const TABLE_SCROLL_FOCUS_JUMP_PX             = 48;

/** セル内で折り返すクラス。はみ出し判定と対で使う */
const TABLE_CELL_WRAP_CLASS = 'cm-md-table-cell-wrap';

/** 幅の指定が無い列の col に付けるクラス。最低幅は CSS が持ち、幅の指定がある列には付けない */
export const TABLE_AUTO_COLUMN_CLASS = 'cm-md-table-auto-column';

/** 列・行ハンドルのヒット幅（px） */
export const TABLE_RESIZE_HANDLE_PX = 14;

/** クリックとドラッグを区別する最小移動量（px） */
export const TABLE_RESIZE_DRAG_THRESHOLD_PX = 4;

// ----------------------------------------------
// レイアウトの記憶
// ----------------------------------------------
/** 表の位置と列数から、ドラッグ中の列幅・行高。プロセス内だけ */
const LAYOUTS = new Map<string, TableLayout>();

/**
 * スクロールコンテナ内での要素位置を返す
 * offsetLeft / offsetTop が含めない親 padding と、現在のスクロール量を補正する
 * @param containerStart - コンテナの画面座標
 * @param elementStart - 要素の画面座標
 * @param scrollOffset - コンテナのスクロール量
 * @returns スクロール領域内の座標
 */
export function ResolveTableRelativeOffset(containerStart: number, elementStart: number, scrollOffset: number): number {
	return elementStart - containerStart + scrollOffset;
}

/**
 * 表本体がラッパーの表示幅を実際に超えているかを返す
 * @param tableLeft - 表左端のスクロール領域内座標
 * @param tableWidth - 表の実幅
 * @param viewportWidth - ラッパーの表示幅
 * @returns 横スクロールが必要か
 */
export function IsTableHorizontallyOverflowing(tableLeft: number, tableWidth: number, viewportWidth: number): boolean {
	return tableLeft + tableWidth > viewportWidth + TABLE_HORIZONTAL_OVERFLOW_TOLERANCE_PX;
}

/**
 * 表の枠に実効の最大高さがあるかを返す
 * none や算出できない指定は、内容の高さのまま伸ばす
 * @param maxHeight - getComputedStyle が返す max-height
 * @returns 高さ制限があるなら true
 */
export function IsTableHeightConstrained(maxHeight: string): boolean {
	// 未指定と none は制限なし。空白だけも制限にしない
	if (maxHeight.trim() === '' || maxHeight === 'none') {
		return false;
	}

	// 算出済みの高さ（px）。min() や vh も getComputedStyle では px になる
	const PIXELS = Number.parseFloat(maxHeight);
	return Number.isFinite(PIXELS) && PIXELS > 0;
}

/**
 * 表本体がラッパーの表示高を実際に超えているかを返す
 * @param tableTop - 表上端のスクロール領域内座標
 * @param tableHeight - 表の実高さ
 * @param viewportHeight - ラッパーの表示高
 * @returns 縦スクロールが必要か
 */
export function IsTableVerticallyOverflowing(tableTop: number, tableHeight: number, viewportHeight: number): boolean {
	return tableTop + tableHeight > viewportHeight + TABLE_VERTICAL_OVERFLOW_TOLERANCE_PX;
}

/** 表枠に覚えているスクロール位置。再生成後に戻す */
export type TableScrollPosition = {
	/** 横スクロール量（px）。先頭は 0 */
	left: number;
	/** 縦スクロール量（px）。先頭は 0 */
	top: number;
};

/** 表の開始位置から、フォーカス前のスクロール。プロセス内だけ */
const TABLE_SCROLL_POSITIONS = new Map<string, TableScrollPosition>();

/**
 * 表枠のスクロール位置を覚える
 * 空の開始位置は覚えず、後から別の表へ誤って戻さない
 * @param tableFrom - 表の開始位置。dataset の文字列
 * @param position - 覚える横と縦の位置
 */
export function RememberTableScroll(tableFrom: string, position: TableScrollPosition): void {
	// 開始位置が無い枠は、再生成時の対応が取れない
	if (!tableFrom) {
		return;
	}

	TABLE_SCROLL_POSITIONS.set(tableFrom, {
		// 横位置の複製。後から引数を変えても影響しない
		left: position.left,
		// 縦位置の複製。後から引数を変えても影響しない
		top: position.top
	});
}

/**
 * 覚えた表枠のスクロール位置を返す
 * @param tableFrom - 表の開始位置。dataset の文字列
 * @returns 横と縦の位置。未記憶なら undefined
 */
export function RecallTableScroll(tableFrom: string): TableScrollPosition | undefined {
	// 開始位置が無い枠は、他の表の位置を返さない
	if (!tableFrom) {
		return undefined;
	}

	// 覚えた位置。無ければ undefined
	const POSITION = TABLE_SCROLL_POSITIONS.get(tableFrom);
	// 未記憶の表は undefined のまま返す
	if (!POSITION) {
		return undefined;
	}

	return {
		// 横位置。呼び出し側が書き換えても記憶は変わらない
		left: POSITION.left,
		// 縦位置。呼び出し側が書き換えても記憶は変わらない
		top: POSITION.top
	};
}

/**
 * 覚えた表枠のスクロール位置をすべて消す
 */
export function ClearTableScrollPositions(): void {
	TABLE_SCROLL_POSITIONS.clear();
}

/**
 * フォーカスで先頭へ飛ばされたスクロールを、操作前の位置へ戻す
 * 少しの調整や、もともと先頭付近の位置はそのまま使う
 * @param previous - 操作前のスクロール量（px）
 * @param next - フォーカス後のスクロール量（px）
 * @returns 維持するスクロール量（px）
 */
export function ResolveFocusedTableScroll(previous: number, next: number): number {
	// 数でない位置は、次の値が数ならそれを使う。どちらも数でなければ先頭
	if (!Number.isFinite(previous) || !Number.isFinite(next)) {
		return Number.isFinite(next) ? Math.max(0, next) : 0;
	}

	// 操作前に進んでいて、フォーカス後が先頭付近なら、操作前の位置を保つ
	if (previous > TABLE_SCROLL_FOCUS_JUMP_PX && next <= TABLE_VERTICAL_OVERFLOW_TOLERANCE_PX) {
		return previous;
	}

	return Math.max(0, next);
}

/**
 * 横にはみ出した表のスクロールを維持するかを返す
 * 先頭にいるときの 1px 差ではスクロールバーを出さない
 * @param rectOverflow - 表本体の矩形が枠の表示幅を超えているか
 * @param scrollWidth - 枠の中身の幅（px）
 * @param clientWidth - 枠の表示幅（px）
 * @param scrollLeft - いまの横位置か、覚えている横位置の大きい方（px）
 * @returns 横スクロールを維持するなら true
 */
export function ShouldKeepTableHorizontalOverflow(rectOverflow: boolean, scrollWidth: number, clientWidth: number, scrollLeft: number): boolean {
	// 表本体が表示幅を超えていれば維持する
	if (rectOverflow) {
		return true;
	}

	// 先頭にいるときは、1px の誤差で横スクロールを出さない
	if (scrollLeft <= TABLE_HORIZONTAL_OVERFLOW_TOLERANCE_PX) {
		return false;
	}

	return scrollWidth > clientWidth + TABLE_HORIZONTAL_OVERFLOW_TOLERANCE_PX;
}

/**
 * 高さ制限のある表の縦スクロールを維持するかを返す
 * 矩形判定が外れても、すでにスクロールしていて中身が高ければ維持する
 * @param heightConstrained - 枠に実効の最大高さがあるか
 * @param rectOverflow - 表本体の矩形が枠の表示高を超えているか
 * @param scrollHeight - 枠の中身の高さ（px）
 * @param clientHeight - 枠の表示高（px）
 * @param scrollTop - いまの縦位置か、覚えている縦位置の大きい方（px）
 * @returns 縦スクロールを維持するなら true
 */
export function ShouldKeepTableVerticalOverflow(heightConstrained: boolean, rectOverflow: boolean, scrollHeight: number, clientHeight: number, scrollTop: number): boolean {
	// 高さ制限が無い表は縦スクロールを持たない
	if (!heightConstrained) {
		return false;
	}

	// 表本体が表示高を超えていれば維持する
	if (rectOverflow) {
		return true;
	}

	// 先頭にいるときは、1px の誤差で縦スクロールを出さない
	if (scrollTop <= TABLE_VERTICAL_OVERFLOW_TOLERANCE_PX) {
		return false;
	}

	return scrollHeight > clientHeight + TABLE_VERTICAL_OVERFLOW_TOLERANCE_PX;
}

/**
 * 表本体の実寸に応じて、横スクロールと高さ制限時の縦スクロールを切り替える
 * 絶対配置のヘッダー・リサイズ要素やサブピクセル丸めは判定対象にしない
 * 最大高さが無い表は縦スクロールにせず、僅かな誤差で縦横スクロールが連鎖しないようにする
 * セルへ戻ったときにブラウザが枠を先頭へ戻しても、はみ出しているあいだは操作前の位置を保つ
 * @param wrap - 表ラッパー
 * @param table - 表
 * @returns 表位置・寸法が変わったときの再同期処理
 */
export function AttachTableHorizontalOverflow(wrap: HTMLElement, table: HTMLTableElement): () => void {
	// 再生成前に覚えた位置。開始位置が無ければ未記憶
	const STORED               = RecallTableScroll(wrap.dataset.tableFrom ?? '');
	// フォーカス前、または再生成前の位置。未記憶なら先頭
	let scrollMemory           = STORED ?? {
		// 横は先頭
		left: 0,
		// 縦は先頭
		top: 0
	};
	// スクロールバーを掴んでいるか。ユーザーの移動は戻さない
	let scrollbarGesture       = false;
	// ホイールで動かした直後か。ユーザーの移動は戻さない
	let wheelScroll            = false;
	// こちらが位置を書き戻している途中か。その scroll では再入しない
	let holdingScroll          = false;
	// フォーカス後の戻しを打ち消す番号。新しいフォーカスで古い予約は捨てる
	let focusRestoreGeneration = 0;

	/**
	 * いまの位置を、表の開始位置へ残す
	 */
	const PUBLISH_SCROLL = (): void => {
		RememberTableScroll(wrap.dataset.tableFrom ?? '', scrollMemory);
	};

	/**
	 * 現在の表実寸から縦横スクロールの要否を同期し、フォーカスで先頭へ戻った位置を戻す
	 */
	const SYNC = (): void => {
		// 表が文書から外れていれば、位置もクラスも変えない
		if (!table.isConnected) {
			return;
		}

		// 枠と表の画面矩形。はみ出し判定の基準
		const WRAP_RECT  = wrap.getBoundingClientRect();
		// 表本体の画面矩形。絶対配置のヘッダーは含まない
		const TABLE_RECT = table.getBoundingClientRect();
		// まだ寸法が無い。覚えている位置を、この計測では消さない
		if (wrap.clientHeight <= 0 || TABLE_RECT.height <= 0) {
			return;
		}

		// スクロールバーかホイールの位置は、フォーカス前の位置より優先する
		if (scrollbarGesture || wheelScroll) {
			scrollMemory = {
				// ユーザーが動かした横位置
				left: wrap.scrollLeft,
				// ユーザーが動かした縦位置
				top: wrap.scrollTop
			};
		}

		// スクロール領域内の表の左端
		const TABLE_LEFT      = ResolveTableRelativeOffset(WRAP_RECT.left, TABLE_RECT.left, wrap.scrollLeft);
		// 表が枠の表示幅を超えているか
		const HORIZONTAL_RECT = IsTableHorizontallyOverflowing(TABLE_LEFT, TABLE_RECT.width, wrap.clientWidth);
		// スクロール領域内の表の上端
		const TABLE_TOP       = ResolveTableRelativeOffset(WRAP_RECT.top, TABLE_RECT.top, wrap.scrollTop);
		// 算出済みの max-height。none のときは高さ制限が無い
		const MAX_HEIGHT      = getComputedStyle(wrap).maxHeight;
		// 高さ制限があるか。無い表は縦スクロールにしない
		const CONSTRAINED     = IsTableHeightConstrained(MAX_HEIGHT);
		// 高さ制限があり、かつ表本体が表示高を超えているか
		const VERTICAL_RECT   = CONSTRAINED && IsTableVerticallyOverflowing(TABLE_TOP, TABLE_RECT.height, wrap.clientHeight);
		// 横スクロールを維持するか。矩形が外れても、進んでいる位置は scrollWidth で見る
		const HORIZONTAL      = ShouldKeepTableHorizontalOverflow(HORIZONTAL_RECT, wrap.scrollWidth, wrap.clientWidth, Math.max(wrap.scrollLeft, scrollMemory.left));
		// 縦スクロールを維持するか。矩形が外れても、進んでいる位置は scrollHeight で見る
		const VERTICAL        = ShouldKeepTableVerticalOverflow(CONSTRAINED, VERTICAL_RECT, wrap.scrollHeight, wrap.clientHeight, Math.max(wrap.scrollTop, scrollMemory.top));
		// セルのクリックではなく、スクロールバーかホイールで動いたか
		const USER_MOVED      = scrollbarGesture || wheelScroll;
		// 書く横位置。はみ出していないときは先頭。ユーザー操作でない先頭への飛びは取り消す
		const NEXT_LEFT       = !HORIZONTAL ? 0 : USER_MOVED ? wrap.scrollLeft : ResolveFocusedTableScroll(scrollMemory.left, wrap.scrollLeft);
		// 書く縦位置。はみ出していないときは先頭。ユーザー操作でない先頭への飛びは取り消す
		const NEXT_TOP        = !VERTICAL ? 0 : USER_MOVED ? wrap.scrollTop : ResolveFocusedTableScroll(scrollMemory.top, wrap.scrollTop);

		wrap.classList.toggle(TABLE_HORIZONTAL_OVERFLOW_CLASS, HORIZONTAL);
		wrap.classList.toggle(TABLE_VERTICAL_OVERFLOW_CLASS, VERTICAL);
		holdingScroll = true;
		// 横位置が違うときだけ書く。同じ値の再代入では scroll を再入させない
		if (wrap.scrollLeft !== NEXT_LEFT) {
			wrap.scrollLeft = NEXT_LEFT;
		}
		// 縦位置が違うときだけ書く。同じ値の再代入では scroll を再入させない
		if (wrap.scrollTop !== NEXT_TOP) {
			wrap.scrollTop = NEXT_TOP;
		}
		holdingScroll = false;
		scrollMemory  = {
			// 書き戻したあとの横位置。はみ出しが無ければ 0
			left: wrap.scrollLeft,
			// 書き戻したあとの縦位置。はみ出しが無ければ 0
			top: wrap.scrollTop
		};
		PUBLISH_SCROLL();
	};

	// 枠自身を押したときはスクロールバー。離すまでユーザーの移動として扱う
	wrap.addEventListener(
		'pointerdown',
		(event) => {
			// セルや表の中はスクロールバーではない
			if (event.target !== wrap) {
				return;
			}

			scrollbarGesture = true;
			// 枠の外でボタンを離しても、この操作の pointerup を受け取る
			if (wrap.setPointerCapture) {
				wrap.setPointerCapture(event.pointerId);
			}
		},
		true
	);
	/**
	 * ボタンを離した次のフレームで、スクロールバー操作を終える
	 * 離した瞬間の scroll は、まだユーザーの移動として扱う
	 */
	const END_SCROLLBAR_GESTURE = (): void => {
		requestAnimationFrame(() => {
			scrollbarGesture = false;
		});
	};
	wrap.addEventListener('pointerup', END_SCROLLBAR_GESTURE, true);
	wrap.addEventListener('pointercancel', END_SCROLLBAR_GESTURE, true);
	// ホイールの移動は、同じフレームの先頭への飛びと区別する
	wrap.addEventListener(
		'wheel',
		() => {
			wheelScroll = true;
			requestAnimationFrame(() => {
				wheelScroll = false;
			});
		},
		{ passive: true }
	);
	// 書き戻し以外のスクロールを覚える。ユーザー操作でない先頭への飛びは戻す
	wrap.addEventListener(
		'scroll',
		() => {
			// こちらが書いた scroll では、位置を取り直さない
			if (holdingScroll) {
				return;
			}

			// スクロールバーとホイールは、そのまま新しい位置にする
			if (scrollbarGesture || wheelScroll) {
				scrollMemory = {
					// ユーザーが動かした横位置
					left: wrap.scrollLeft,
					// ユーザーが動かした縦位置
					top: wrap.scrollTop
				};
				PUBLISH_SCROLL();
				return;
			}

			// 戻す横位置。先頭への飛びでなければ、いまの位置と同じ
			const NEXT_LEFT = ResolveFocusedTableScroll(scrollMemory.left, wrap.scrollLeft);
			// 戻す縦位置。先頭への飛びでなければ、いまの位置と同じ
			const NEXT_TOP  = ResolveFocusedTableScroll(scrollMemory.top, wrap.scrollTop);
			// 先頭へ飛んだので戻すか。少しの移動はここに入らない
			const JUMPED    = NEXT_LEFT !== wrap.scrollLeft || NEXT_TOP !== wrap.scrollTop;
			// 先頭への飛びでなければ、いまの位置を次の基準にする
			if (!JUMPED) {
				scrollMemory = {
					// いまの横位置
					left: wrap.scrollLeft,
					// いまの縦位置
					top: wrap.scrollTop
				};
				PUBLISH_SCROLL();
				return;
			}

			SYNC();
		},
		{ passive: true }
	);
	// セルへフォーカスが戻ったあと、ブラウザが遅れて先頭へ動かしても位置を戻す
	wrap.addEventListener('focusin', () => {
		focusRestoreGeneration += 1;
		// このフォーカスの番号。次のフォーカスが来たら、この予約は捨てる
		const GENERATION        = focusRestoreGeneration;
		/**
		 * このフォーカスの予約が生きていれば、位置を同期する
		 */
		const FINISH            = (): void => {
			// 新しいフォーカスが来ていれば、古い予約では動かさない
			if (GENERATION !== focusRestoreGeneration) {
				return;
			}

			SYNC();
		};
		FINISH();
		queueMicrotask(FINISH);
		setTimeout(() => {
			FINISH();
			requestAnimationFrame(FINISH);
		}, 0);
	});

	SYNC();
	requestAnimationFrame(SYNC);
	// 枠と表の寸法変化ではみ出しを見直す
	const OBSERVER = new ResizeObserver(() => {
		// 表が文書から外れたら監視を止める
		if (!table.isConnected) {
			OBSERVER.disconnect();
			return;
		}

		SYNC();
	});
	OBSERVER.observe(wrap);
	OBSERVER.observe(table);
	return SYNC;
}

/**
 * 表レイアウトの保存キーを返す
 * @param tableFrom - 表の開始位置
 * @param columnCount - 列数
 * @returns キー
 */
export function GetTableLayoutKey(tableFrom: number, columnCount: number): string {
	return `${tableFrom}:${columnCount}`;
}

/**
 * ドラッグで決めた列幅・行高を覚える
 * @param key - 保存キー
 * @param layout - レイアウト
 */
export function RememberTableLayout(key: string, layout: TableLayout): void {
	// 配列を複製して覚える。呼び出し側の配列を後から変えても影響しない
	LAYOUTS.set(key, {
		// 列幅の複製。未設定ならプロパティ自体を置かない
		widths: layout.widths ? [...layout.widths] : undefined,
		// 行高の複製。未設定ならプロパティ自体を置かない
		heights: layout.heights ? [...layout.heights] : undefined
	});
}

/**
 * 1 表の保存レイアウトを消す
 * @param key - 保存キー
 */
export function ForgetTableLayout(key: string): void {
	LAYOUTS.delete(key);
}

/**
 * 保存した列幅・行高を返す
 * @param key - 保存キー
 * @returns レイアウト
 */
export function RecallTableLayout(key: string): TableLayout | undefined {
	// 覚えたレイアウト。無ければ undefined
	const LAYOUT = LAYOUTS.get(key);
	// 未記憶の表は undefined のまま返す
	if (!LAYOUT) {
		return undefined;
	}

	// 配列を複製して返す。記憶側を呼び出し側から書き換えさせない
	return {
		// 列幅の複製。未設定なら undefined
		widths: LAYOUT.widths ? [...LAYOUT.widths] : undefined,
		// 行高の複製。未設定なら undefined
		heights: LAYOUT.heights ? [...LAYOUT.heights] : undefined
	};
}

/**
 * 試験用に保存レイアウトを消す
 */
export function ClearTableLayouts(): void {
	LAYOUTS.clear();
}

/**
 * 列ヒットと行ヒットのうち近い方を返す
 * @param columnHit - 列
 * @param rowHit - 行
 * @returns ヒット
 */
export function ResolveTableResizeHit(columnHit: { index: number; distance: number } | null, rowHit: { index: number; distance: number } | null): TableResizeHit | null {
	// 列と行の両方に当たったときは、距離が近い軸を採用する
	if (columnHit && rowHit) {
		return columnHit.distance <= rowHit.distance
			? {
				// 列境界。行より近いか同じ
				kind: 'col',
				// 動かした列番号
				index: columnHit.index
			}
			: {
				// 行境界。列より近い
				kind: 'row',
				// 動かした行番号
				index: rowHit.index
			};
	}

	// 列だけ当たったときは列境界にする
	if (columnHit) {
		// 列だけ当たった境界
		return {
			// 列境界
			kind: 'col',
			// 動かした列番号
			index: columnHit.index
		};
	}

	// 行だけ当たったときは行境界にする
	if (rowHit) {
		// 行だけ当たった境界
		return {
			// 行境界
			kind: 'row',
			// 動かした行番号
			index: rowHit.index
		};
	}

	return null;
}

/**
 * 列幅の下限を適用する
 * @param width - 幅
 * @returns クランプ後
 */
export function ClampColumnWidth(width: number): number {
	return Math.max(MIN_COLUMN_WIDTH, Math.round(width));
}

/**
 * 行高の下限を適用する
 * @param height - 高さ
 * @returns クランプ後
 */
export function ClampRowHeight(height: number): number {
	return Math.max(MIN_ROW_HEIGHT, Math.round(height));
}

/**
 * 表全体へ固定する幅を返す。列幅の指定が全列にそろっているときだけ固定する
 * 列の追加直後や、ソースへ手で列を足した表には、幅の指定が無い列が残る
 * その表を指定済みの列幅の合計で固定すると、残りの列へ割り当てる幅が 0 になり、列が見えなくなる
 * @param widths - 左からの列幅（px）。0 以下は未指定。列数より短いときは、足りない列を未指定とみなす
 * @param columnCount - 表の列数
 * @returns 下限を適用した列幅の合計（px）。未指定の列が1つでもあるか、列が無いときは null
 */
export function ResolveFixedTableWidth(widths: number[] | undefined, columnCount: number): number | null {
	// 列数に収まる列幅。列数を超えた分は表示されないので合計に入れない
	const VISIBLE_WIDTHS = (widths ?? []).slice(0, columnCount);
	// 列が無い、列幅が列数に足りない、または未指定の列がある。どれか一つでも表の幅を固定しない
	if (columnCount <= 0 || VISIBLE_WIDTHS.length < columnCount || VISIBLE_WIDTHS.some((width) => width <= 0)) {
		return null;
	}

	return VISIBLE_WIDTHS.reduce((total, width) => total + ClampColumnWidth(width), 0);
}

/**
 * 保存した列幅・行高を表へ適用する
 * 幅の指定が無い列は内容に合う幅にし、短い内容でも最低幅より細くしない
 * @param table - 表
 * @param layout - レイアウト
 */
export function ApplyTableLayout(table: HTMLTableElement, layout: TableLayout | undefined): void {
	// 描画上の列数。0 なら幅を当てない
	const COLUMN_COUNT = GetRenderedColumnCount(table);
	// レイアウトが無い、幅も高さも空、または列が 0 のときは固定を外す。どれか一つでも外す
	if (!layout || (!layout.widths?.length && !layout.heights?.length) || COLUMN_COUNT === 0) {
		table.classList.remove('is-resized');
		table.style.tableLayout = '';
		table.style.width       = '';
		ApplyColumnWidths(table, COLUMN_COUNT, undefined);
		ClearRowHeights(table);
		SyncTableCellWrapping(table);
		return;
	}

	// 列幅の配列があるか。行高だけなら表全体の幅は固定しない
	const HAS_WIDTHS  = Boolean(layout.widths?.length);
	// 表全体へ固定する幅（px）。幅の指定が無い列があれば null
	const FIXED_WIDTH = ResolveFixedTableWidth(layout.widths, COLUMN_COUNT);
	// 列幅があるときだけリサイズ済みの見た目にする
	if (HAS_WIDTHS) {
		table.classList.add('is-resized');
		// fixed は幅の指定が無い列を 0px にするので、全列の幅がそろったときだけ使う
		table.style.tableLayout = FIXED_WIDTH === null ? 'auto' : 'fixed';
		table.style.width       = FIXED_WIDTH === null ? '' : `${FIXED_WIDTH}px`;
	} else {
		table.classList.remove('is-resized');
		table.style.tableLayout = '';
		table.style.width       = '';
	}

	ApplyColumnWidths(table, COLUMN_COUNT, layout.widths);

	// 行高の配列があるときだけ、各行へ高さを入れる
	if (layout.heights && layout.heights.length > 0) {
		[...table.rows].forEach((row, index) => {
			// この行の保存高さ。未設定は undefined
			const HEIGHT     = layout.heights?.[index];
			row.style.height = HEIGHT && HEIGHT > 0 ? `${ClampRowHeight(HEIGHT)}px` : '';
		});
	} else {
		ClearRowHeights(table);
	}

	SyncTableCellWrapping(table, HAS_WIDTHS ? layout.widths : undefined, FIXED_WIDTH !== null);
}

/**
 * 列ごとの col へ、指定された幅か、幅の指定が無い列の最低幅のどちらかを付ける
 * 最低幅は列の中身を見ずに付ける。中身で決めると、列を追加して1文字入れた時点で列が細く縮む
 * @param table - 表
 * @param columnCount - 表の列数。0 なら何もしない
 * @param widths - 左からの列幅（px）。0 以下は未指定。省略時は全列を未指定とみなす
 */
function ApplyColumnWidths(table: HTMLTableElement, columnCount: number, widths: number[] | undefined): void {
	// 列が無い表には、幅を付ける col が無い
	if (columnCount <= 0) {
		return;
	}

	[...EnsureColGroup(table, columnCount).children].forEach((column, index) => {
		// この列の保存幅。未設定は 0
		const WIDTH        = widths?.[index] ?? 0;
		// 幅を入れる col
		const COLUMN       = column as HTMLElement;
		// 正の幅だけ下限を適用して入れる。未指定の列は空に戻し、内容に合う幅へ任せる
		COLUMN.style.width = WIDTH > 0 ? `${ClampColumnWidth(WIDTH)}px` : '';
		// 最低幅より細く調整した列はその幅を優先するため、幅の指定がある列には付けない
		COLUMN.classList.toggle(TABLE_AUTO_COLUMN_CLASS, WIDTH <= 0);
	});
}

/**
 * 固定列幅から横へはみ出すセルだけを折り返す
 * @param contentWidth - セル内容の折り返し前の横幅
 * @param availableWidth - セル内の利用可能幅
 * @param tolerance - サブピクセル丸めの許容値
 * @returns 折り返すとき true
 */
export function ShouldWrapTableCell(contentWidth: number, availableWidth: number, tolerance = 1): boolean {
	return contentWidth > availableWidth + tolerance;
}

/**
 * 固定列幅に収まらないセルだけへ折り返しクラスを付ける
 * 表の幅を固定していないときは、幅を指定した列のセルすべてへ付ける
 * @param table - 表
 * @param widths - 固定した列幅。0 以下は未指定。省略時はどのセルも折り返さない
 * @param isTableWidthFixed - 表全体の幅を固定しているか。省略時は固定しているものとして扱う
 */
function SyncTableCellWrapping(table: HTMLTableElement, widths?: number[], isTableWidthFixed = true): void {
	// 折り返しを見直すセル。一度クラスを外してから付け直す
	const CELLS = [...table.querySelectorAll<HTMLElement>('th, td')];
	CELLS.forEach((cell) => cell.classList.remove(TABLE_CELL_WRAP_CLASS));
	// 固定列幅が無い表は折り返しクラスを付けない
	if (!widths?.length) {
		return;
	}

	CELLS.forEach((cell) => {
		// 列番号と結合を読むためのセル
		const TABLE_CELL  = cell as HTMLTableCellElement;
		// 開始列。dataset が無ければ 0
		const COLUMN      = Number(TABLE_CELL.dataset.tableColumn) || 0;
		// 占める列数。1 未満にはしない
		const COLSPAN     = Math.max(1, TABLE_CELL.colSpan || 1);
		// 結合範囲の列幅（px）。0 以下は未指定
		const CELL_WIDTHS = widths.slice(COLUMN, COLUMN + COLSPAN);
		// 表の幅を固定していないと、折り返さないセルの内容が指定済みの列幅を押し広げる
		if (!isTableWidthFixed) {
			// 結合範囲の全列に幅の指定があるか。未指定の列を含むセルは内容に合わせて広げる
			const HAS_ALL_WIDTHS = CELL_WIDTHS.length === COLSPAN && CELL_WIDTHS.every((width) => width > 0);
			cell.classList.toggle(TABLE_CELL_WRAP_CLASS, HAS_ALL_WIDTHS);
			return;
		}

		// 結合範囲の固定幅の合計（px）
		const FIXED_WIDTH     = CELL_WIDTHS.reduce((total, width) => total + ClampColumnWidth(width), 0);
		// パディングを引くための計算スタイル。窓が無ければ undefined
		const STYLE           = cell.ownerDocument.defaultView?.getComputedStyle(cell);
		// 折り返す前の内容幅（px）
		const CONTENT_WIDTH   = MeasureTableCellContentWidth(cell, STYLE);
		// 左右パディングの合計（px）。スタイルが無ければ 0
		const PADDING         = Number.parseFloat(STYLE?.paddingLeft ?? '0') + Number.parseFloat(STYLE?.paddingRight ?? '0');
		// 内容に使える幅（px）。負なら 0
		const AVAILABLE_WIDTH = Math.max(0, FIXED_WIDTH - PADDING);
		cell.classList.toggle(TABLE_CELL_WRAP_CLASS, ShouldWrapTableCell(CONTENT_WIDTH, AVAILABLE_WIDTH));
	});
}

/**
 * セル文字列を折り返さない状態で測定する。セル内の block 要素幅には依存しない
 * @param cell - セル
 * @param style - セルの計算済みのスタイル。無いときは既定の字で測る
 * @returns 折り返さない幅（px）
 */
function MeasureTableCellContentWidth(cell: HTMLElement, style: CSSStyleDeclaration | undefined): number {
	// 折り返さずに幅を測るための見えない要素
	const PROBE = cell.ownerDocument.createElement('span');

	PROBE.textContent         = cell.textContent ?? '';
	PROBE.style.position      = 'fixed';
	PROBE.style.left          = '-100000px';
	PROBE.style.top           = '0';
	PROBE.style.display       = 'inline-block';
	PROBE.style.visibility    = 'hidden';
	PROBE.style.pointerEvents = 'none';
	PROBE.style.whiteSpace    = 'pre';
	PROBE.style.width         = 'max-content';
	PROBE.style.maxWidth      = 'none';
	PROBE.style.font          = style?.font ?? '';
	PROBE.style.letterSpacing = style?.letterSpacing ?? '';
	PROBE.style.wordSpacing   = style?.wordSpacing ?? '';
	PROBE.style.textTransform = style?.textTransform ?? '';
	cell.ownerDocument.body.appendChild(PROBE);
	// 折り返さない内容幅（px）
	const WIDTH = PROBE.getBoundingClientRect().width;
	PROBE.remove();
	return WIDTH;
}

/**
 * リサイズ対象の軸で、クリックではなくドラッグとみなす距離を移動したか判定する
 * @param hit - 動かす境界
 * @param start - 押した位置
 * @param current - 今の位置
 * @param threshold - ドラッグとみなす距離（px）
 * @returns ドラッグとみなすとき true
 */
export function HasTableResizePointerMoved(hit: TableResizeHit, start: { x: number; y: number }, current: { x: number; y: number }, threshold = TABLE_RESIZE_DRAG_THRESHOLD_PX): boolean {
	// 列なら横移動、行なら縦移動（px）
	const DELTA = hit.kind === 'col' ? current.x - start.x : current.y - start.y;
	return Math.abs(DELTA) >= threshold;
}

/**
 * 操作対象以外の寸法は、既に保存済みの場合だけドラッグ中の固定値へ含める
 * @param hit - 動かす境界
 * @param measured - 測った寸法
 * @param hadPersistedWidths - 列幅を保存済みか
 * @param hadPersistedHeights - 行高を保存済みか
 * @returns ドラッグ中に使う寸法
 */
export function ResolveActiveTableResizeLayout(hit: TableResizeHit, measured: TableLayout, hadPersistedWidths: boolean, hadPersistedHeights: boolean): TableLayout {
	// 動かした軸は測った値を使い、動かしていない軸は保存済みのときだけ残す
	return {
		// 列ドラッグか、もともと列幅を保存していたときだけ列幅を返す
		widths: hit.kind === 'col' || hadPersistedWidths ? measured.widths : undefined,
		// 行ドラッグか、もともと行高を保存していたときだけ行高を返す
		heights: hit.kind === 'row' || hadPersistedHeights ? measured.heights : undefined
	};
}

/**
 * 罫線ドラッグで列幅・行高を変えられるようにする
 * @param wrap - 表ラッパー
 * @param table - 表
 * @param key - 保存キー
 * @param options - ソースのレイアウトと確定時の書き戻し。省略可
 * @returns 表位置が変わったときの再同期処理
 */
export function AttachTableResize(wrap: HTMLElement, table: HTMLTableElement, key: string, options: TableResizeOptions = {}): () => void {
	ApplyTableLayout(table, options.layout);

	// 罫線上へハンドルを置く透明な層
	const OVERLAY     = document.createElement('div');
	OVERLAY.className = 'cm-md-table-resize-overlay';
	OVERLAY.setAttribute('aria-hidden', 'true');
	wrap.appendChild(OVERLAY);

	/**
	 * ハンドル位置を表の実寸に合わせる
	 */
	const SYNC = (): void => {
		SyncTableResizeHandles(OVERLAY, table, key, options.onPersist);
	};

	SYNC();
	requestAnimationFrame(SYNC);

	// 表の寸法変化でハンドル位置を合わせ直す。ドラッグ中は動かさない
	const OBSERVER = new ResizeObserver(() => {
		// 表が文書から外れたら監視を止める
		if (!table.isConnected) {
			OBSERVER.disconnect();
			return;
		}

		// ドラッグ中の再配置は、幅の変化でハンドルが追従してずれるので止める
		if (table.classList.contains('is-resizing')) {
			return;
		}

		SYNC();
	});
	OBSERVER.observe(table);
	table.querySelectorAll('img').forEach((image) => {
		// まだ読み終わっていない画像だけ、読み込み後にハンドルを合わせ直す
		if (!image.complete) {
			// 画像の寸法が決まってから、一度だけハンドル位置を更新する
			image.addEventListener('load', SYNC, { once: true });
		}
	});

	return SYNC;
}

/**
 * 列・行のドラッグハンドルを罫線上へ置く
 * @param overlay - オーバーレイ
 * @param table - 表
 * @param key - 保存キー
 * @param onPersist - 確定時。省略可
 */
export function SyncTableResizeHandles(overlay: HTMLElement, table: HTMLTableElement, key: string, onPersist?: (layout: TableLayout, hit: TableResizeHit) => void): void {
	overlay.replaceChildren();
	// 表の画面矩形。オーバーレイの大きさと行ハンドルの基準
	const TABLE_RECT = table.getBoundingClientRect();
	// オーバーレイの親。無ければ null
	const WRAP       = overlay.parentElement;
	// 親の画面矩形。無ければ undefined
	const WRAP_RECT  = WRAP?.getBoundingClientRect();
	// 親があるときはスクロールを補正した左端。無ければ offsetLeft
	const TABLE_LEFT = WRAP && WRAP_RECT ? ResolveTableRelativeOffset(WRAP_RECT.left, TABLE_RECT.left, WRAP.scrollLeft) : table.offsetLeft;
	// 親があるときはスクロールを補正した上端。無ければ offsetTop
	const TABLE_TOP  = WRAP && WRAP_RECT ? ResolveTableRelativeOffset(WRAP_RECT.top, TABLE_RECT.top, WRAP.scrollTop) : table.offsetTop;

	overlay.style.left   = `${TABLE_LEFT}px`;
	overlay.style.top    = `${TABLE_TOP}px`;
	overlay.style.width  = `${TABLE_RECT.width}px`;
	overlay.style.height = `${TABLE_RECT.height}px`;

	// 行要素。空ならハンドルを置かない
	const ROWS = [...table.rows];
	// 行が無い表には列ハンドルも置かない
	if (ROWS.length === 0) {
		return;
	}

	// 描画上の列数。右端の計算に使う
	const COLUMN_COUNT = GetRenderedColumnCount(table);
	// セルの位置と幅。結合をまたいだ境界を出す
	const BOXES        = CollectTableCellBoxes(table);
	ComputeColumnRightEdges(BOXES, COLUMN_COUNT).forEach((right, index) => {
		// 右端が 0 以下の列には境界が無いのでハンドルを置かない
		if (right <= 0) {
			return;
		}

		// 列境界のハンドル。右端からヒット幅だけ左へずらす
		const HANDLE        = document.createElement('div');
		HANDLE.className    = 'cm-md-table-col-resizer';
		HANDLE.title        = 'ドラッグして列幅を変更';
		HANDLE.style.left   = `${right - TABLE_RESIZE_HANDLE_PX}px`;
		HANDLE.style.top    = '0';
		HANDLE.style.height = `${TABLE_RECT.height}px`;
		// この列境界を動かすハンドル
		BindResizeHandle(
			HANDLE,
			table,
			key,
			{
				// 列境界
				kind: 'col',
				// 動かした列番号
				index
			},
			overlay,
			onPersist
		);
		overlay.appendChild(HANDLE);
	});

	ROWS.forEach((row, index) => {
		// 行の画面矩形。ハンドルは下端へ置く
		const ROW_RECT     = row.getBoundingClientRect();
		// 行境界のハンドル
		const HANDLE       = document.createElement('div');
		HANDLE.className   = 'cm-md-table-row-resizer';
		HANDLE.title       = 'ドラッグして行高を変更';
		HANDLE.style.left  = '0';
		HANDLE.style.top   = `${ROW_RECT.bottom - TABLE_RECT.top - TABLE_RESIZE_HANDLE_PX}px`;
		HANDLE.style.width = `${TABLE_RECT.width}px`;
		// この行境界を動かすハンドル
		BindResizeHandle(
			HANDLE,
			table,
			key,
			{
				// 行境界
				kind: 'row',
				// 動かした行番号
				index
			},
			overlay,
			onPersist
		);
		overlay.appendChild(HANDLE);
	});
}

/**
 * 現在の列幅・行高を測る
 * @param table - 表
 * @returns レイアウト
 */
export function MeasureTableLayout(table: HTMLTableElement): TableLayout {
	// 描画上の列数。幅配列の長さ
	const COLUMN_COUNT = GetRenderedColumnCount(table);
	// いまの列幅と行高。ドラッグ開始の基準
	return {
		// 結合を割った列幅
		widths: ComputeColumnWidths(CollectTableCellBoxes(table), COLUMN_COUNT),
		// 各行の高さ。下限を適用する
		heights: [...table.rows].map((row) => ClampRowHeight(row.getBoundingClientRect().height))
	};
}

/**
 * 描画済みセルの列位置と幅を集める
 * @param table - 表
 * @returns 描画済みセルの列位置と幅を集める
 */
export function CollectTableCellBoxes(table: HTMLTableElement): TableCellBox[] {
	// 表の画面矩形。セル位置を表の左端からの値にする
	const TABLE_RECT = table.getBoundingClientRect();
	return [...table.querySelectorAll('th, td')].map((cell) => {
		// セルの画面矩形
		const RECT = cell.getBoundingClientRect();
		// 列位置と表内の横幅
		return {
			// 開始列。dataset が無ければ 0
			column: Number((cell as HTMLTableCellElement).dataset.tableColumn) || 0,
			// 占める列数。未設定は 1
			colspan: (cell as HTMLTableCellElement).colSpan || 1,
			// 表の左端からの位置（px）
			left: RECT.left - TABLE_RECT.left,
			// セルの幅（px）
			width: RECT.width
		};
	});
}

/**
 * 各列の右端位置を返す。結合セルでも列境界を出す
 * @param boxes - セル
 * @param columnCount - 列数
 * @returns 各列の右端位置を返す。結合セルでも列境界を出す
 */
export function ComputeColumnRightEdges(boxes: TableCellBox[], columnCount: number): number[] {
	// 列ごとの右端。初期は 0 で、境界が無い列はハンドルを置かない
	const EDGES = Array.from({ length: columnCount }, () => 0);
	for (let column = 0; column < columnCount; column += 1) {
		// この列で終わるセル。結合の終端
		const ENDING = boxes.find((box) => box.column + box.colspan - 1 === column);
		// 終端セルがある列は、その右端を境界にする
		if (ENDING) {
			EDGES[column] = ENDING.left + ENDING.width;
			continue;
		}

		// この列を覆う結合セル。終端が先の列にある
		const COVERING = boxes.find((box) => box.column <= column && box.column + box.colspan - 1 >= column);
		// 覆うセルがあるときだけ、列数で割った位置を右端にする
		if (COVERING) {
			EDGES[column] = COVERING.left + COVERING.width * ((column - COVERING.column + 1) / COVERING.colspan);
		}
	}

	return EDGES;
}

/**
 * 各列の幅を返す。結合セルは幅を列数で割る
 * @param boxes - セル
 * @param columnCount - 列数
 * @returns 各列の幅を返す。結合セルは幅を列数で割る
 */
export function ComputeColumnWidths(boxes: TableCellBox[], columnCount: number): number[] {
	// 列ごとの幅。初期は 0 で、後で下限を適用する
	const WIDTHS = Array.from({ length: columnCount }, () => 0);
	for (let column = 0; column < columnCount; column += 1) {
		// この列から始まり、結合していないセル
		const UNMERGED = boxes.filter((box) => box.column === column && box.colspan === 1);
		// 非結合セルがある列は、その最大幅を列幅にする
		if (UNMERGED.length > 0) {
			WIDTHS[column] = Math.max(...UNMERGED.map((box) => box.width));
			continue;
		}

		// この列を覆う結合セル。幅は列数で割る
		const COVERING = boxes.find((box) => box.column <= column && box.column + box.colspan - 1 >= column);
		// 覆うセルがあるときだけ、その幅を列数で割る
		if (COVERING) {
			WIDTHS[column] = COVERING.width / COVERING.colspan;
		}
	}

	return WIDTHS.map((width) => ClampColumnWidth(width || MIN_COLUMN_WIDTH));
}

/**
 * 境界のハンドルへ、ドラッグで寸法を変える操作を付ける
 * @param handle - ハンドル
 * @param table - 表
 * @param key - 保存キー
 * @param hit - ヒット
 * @param overlay - オーバーレイ
 * @param onPersist - 寸法を保存するときに呼ぶ。無いときは保存しない
 */
function BindResizeHandle(handle: HTMLElement, table: HTMLTableElement, key: string, hit: TableResizeHit, overlay: HTMLElement, onPersist?: (layout: TableLayout, hit: TableResizeHit) => void): void {
	// 左ボタンの押下だけ、列または行のドラッグを始める
	handle.addEventListener('pointerdown', (event) => {
		// 左ボタン以外は寸法を変えない
		if (event.button !== 0) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		StartTableResize(
			table,
			key,
			hit,
			event,
			() => {
				// ドラッグが終わったあとだけハンドルを置き直す。移動中は追従させない
				if (!table.classList.contains('is-resizing')) {
					SyncTableResizeHandles(overlay, table, key, onPersist);
				}
			},
			onPersist
		);
	});
}

/**
 * 表の寸法のドラッグを始める
 * @param table - 表
 * @param _key - 互換用（ドラッグ中は共有メモリへ書かない）
 * @param hit - ヒット
 * @param event - 開始イベント
 * @param onSync - ハンドル再配置
 * @param onPersist - 寸法を保存するときに呼ぶ。無いときは保存しない
 */
function StartTableResize(table: HTMLTableElement, _key: string, hit: TableResizeHit, event: PointerEvent, onSync: () => void, onPersist?: (layout: TableLayout, hit: TableResizeHit) => void): void {
	// 開始時の列幅と行高。ドラッグ中の基準
	const MEASURED              = MeasureTableLayout(table);
	// 書き換える列幅。未計測なら空
	const WIDTHS                = [...(MEASURED.widths ?? [])];
	// 書き換える行高。未計測なら空
	const HEIGHTS               = [...(MEASURED.heights ?? [])];
	// 開始時の画面 X
	const START_X               = event.clientX;
	// 開始時の画面 Y
	const START_Y               = event.clientY;
	// 動かす列の開始幅。未設定は下限
	const START_W               = WIDTHS[hit.index] ?? MIN_COLUMN_WIDTH;
	// 動かす行の開始高さ。未設定は下限
	const START_H               = HEIGHTS[hit.index] ?? MIN_ROW_HEIGHT;
	// 押したハンドル。要素でなければキャプチャしない
	const HANDLE                = event.currentTarget;
	// クリックとドラッグを区別する開始座標
	const START                 = {
		// 開始時の画面 X
		x: START_X,
		// 開始時の画面 Y
		y: START_Y
	};
	// ドラッグ前から列幅が固定されていたか
	const HAD_PERSISTED_WIDTHS  = table.classList.contains('is-resized');
	// どれかの行に高さが入っていたか
	const HAD_PERSISTED_HEIGHTS = [...table.rows].some((row) => row.style.height !== '');

	// しきい値を超えてから true。クリックだけでは確定しない
	let resizing = false;
	// ハンドル要素のときだけ、ポインタをキャプチャする
	if (HANDLE instanceof HTMLElement) {
		HANDLE.setPointerCapture(event.pointerId);
	}

	/**
	 * @param moveEvent - 移動
	 */
	const ON_MOVE = (moveEvent: PointerEvent): void => {
		// まだドラッグとみなせず、かつしきい値未満の移動は寸法を変えない。どちらか一方でも return
		if (
			!resizing &&
			!HasTableResizePointerMoved(hit, START, {
				// 移動中の画面 X
				x: moveEvent.clientX,
				// 移動中の画面 Y
				y: moveEvent.clientY
			})
		) {
			return;
		}

		// しきい値を超えた最初の移動だけ、ドラッグ中の印を付ける
		if (!resizing) {
			resizing = true;
			table.classList.add('is-resizing');
			// ハンドル要素のときだけ、操作中の見た目を付ける
			if (HANDLE instanceof HTMLElement) {
				HANDLE.classList.add('is-active');
			}
		}

		// 列境界だけ幅を更新する。行境界は高さ側
		if (hit.kind === 'col') {
			WIDTHS[hit.index] = ClampColumnWidth(START_W + (moveEvent.clientX - START_X));
		} else {
			HEIGHTS[hit.index] = ClampRowHeight(START_H + (moveEvent.clientY - START_Y));
		}

		ApplyTableLayout(
			table,
			ResolveActiveTableResizeLayout(
				hit,
				// ドラッグ中の測り直し。動かしていない軸は関数側が落とす
				{
					// いまの列幅
					widths: WIDTHS,
					// いまの行高
					heights: HEIGHTS
				},
				HAD_PERSISTED_WIDTHS,
				HAD_PERSISTED_HEIGHTS
			)
		);
	};

	/**
	 * @param endEvent - 終了
	 */
	const ON_UP = (endEvent: PointerEvent): void => {
		// ドラッグになっていたときだけ、移動中の印を外す
		if (resizing) {
			table.classList.remove('is-resizing');
		}
		// ハンドル要素のときだけ、見た目と監視を外す
		if (HANDLE instanceof HTMLElement) {
			// ドラッグになっていたときだけ、操作中の見た目を外す
			if (resizing) {
				HANDLE.classList.remove('is-active');
			}
			// まだキャプチャを持っているときだけ解放する
			if (HANDLE.hasPointerCapture(endEvent.pointerId)) {
				HANDLE.releasePointerCapture(endEvent.pointerId);
			}

			HANDLE.removeEventListener('pointermove', ON_MOVE);
			HANDLE.removeEventListener('pointerup', ON_UP);
			HANDLE.removeEventListener('pointercancel', ON_UP);
		}

		// しきい値を超えたドラッグだけ、ハンドル再配置と保存を行う
		if (resizing) {
			onSync();
			onPersist?.(
				{
					// 確定した列幅
					widths: WIDTHS,
					// 確定した行高
					heights: HEIGHTS
				},
				hit
			);
		}
	};

	// ハンドル要素のときだけ、移動と終了をその要素で受ける
	if (HANDLE instanceof HTMLElement) {
		// 移動のたびに、しきい値を超えてから寸法を更新する
		HANDLE.addEventListener('pointermove', ON_MOVE);
		// 離したときに寸法を確定する
		HANDLE.addEventListener('pointerup', ON_UP);
		// キャンセルでも同じ確定にする
		HANDLE.addEventListener('pointercancel', ON_UP);
	}
}

/**
 * @param table - 表
 * @param columnCount - 列数
 * @returns colgroup
 */
/**
 * 表の論理列数を返す
 * @param table - 表
 * @returns 表の論理列数
 */
export function GetRenderedColumnCount(table: HTMLTableElement): number {
	// dataset の列数。未設定や不正は NaN
	const FROM_DATA = Number(table.dataset.columnCount);
	// 正の整数が入っているときだけ、それを論理列数にする。どちらか一方が欠けてもセルから数える
	if (Number.isInteger(FROM_DATA) && FROM_DATA > 0) {
		return FROM_DATA;
	}

	// セルの終端列の最大。セルが無ければ 0
	const FROM_CELLS = Math.max(
		0,
		...[...table.querySelectorAll('th, td')].map((cell) => {
			// 開始列。dataset が無ければ 0
			const START = Number((cell as HTMLTableCellElement).dataset.tableColumn) || 0;
			return START + ((cell as HTMLTableCellElement).colSpan || 1);
		})
	);
	return FROM_CELLS;
}

/**
 * @param table - 表
 * @param columnCount - 列数
 * @returns colgroup
 */
function EnsureColGroup(table: HTMLTableElement, columnCount: number): HTMLTableColElement {
	// 既存の colgroup。無ければ作る
	let group = table.querySelector('colgroup');
	// colgroup が無い表には、先頭へ新しい要素を入れる
	if (!group) {
		group = document.createElement('colgroup');
		table.insertBefore(group, table.firstChild);
	}

	while (group.children.length < columnCount) {
		group.appendChild(document.createElement('col'));
	}

	while (group.children.length > columnCount) {
		group.lastElementChild?.remove();
	}

	return group;
}

/**
 * @param table - 表
 */
function ClearRowHeights(table: HTMLTableElement): void {
	[...table.rows].forEach((row) => {
		row.style.height = '';
	});
}
