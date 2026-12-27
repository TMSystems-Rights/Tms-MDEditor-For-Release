/**
 * 列幅と行高の下限、ヒット判定、レイアウト記憶を検証する
 * CSS と実装ソースは読み取り専用の定数で、ドラッグ中の DOM は作らない
 * @file
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { EXPORT_PREVIEW_CSS } from '../export/exportCss';
import {
	TABLE_RESIZE_DRAG_THRESHOLD_PX, // 4px 未満の移動をドラッグにしない閾値
	TABLE_RESIZE_HANDLE_PX, // 列と行の罫線を掴む幅
	ClampColumnWidth, // 細すぎる列幅を下限へ戻す
	ClampRowHeight, // 低すぎる行高を下限へ戻す
	ClearTableLayouts, // ケース間で残る寸法記憶を空にする
	ClearTableScrollPositions, // ケース間で残るスクロール記憶を空にする
	ComputeColumnRightEdges, // 結合をまたいだ列の右端座標
	ComputeColumnWidths, // セル幅から列幅の配列を作る
	ForgetTableLayout, // 書き戻し後に1表の寸法だけ消す
	GetTableLayoutKey, // 開始位置と列数を結んだ保存キー
	HasTableResizePointerMoved, // 閾値以上動いたときだけドラッグ
	IsTableHeightConstrained, // none 以外の max-height があるか
	IsTableHorizontallyOverflowing, // 表示幅を超えたときだけ横スクロール
	IsTableVerticallyOverflowing, // 表示高を超えたときだけ縦スクロール
	RecallTableLayout, // キーに紐づく列幅と行高
	RecallTableScroll, // 表の開始位置に紐づくスクロール
	RememberTableLayout, // ドラッグ結果の列幅と行高
	RememberTableScroll, // 再フォーカス前の枠スクロール
	ResolveActiveTableResizeLayout, // 動かしている軸だけ新しい寸法にする
	ResolveFixedTableWidth, // 全列に幅があるときだけ表全体の幅を固定する
	ResolveFocusedTableScroll, // 先頭へ初期化された位置を操作前へ戻す
	ResolveTableResizeHit, // 近い列境界か行境界か
	ResolveTableRelativeOffset, // 親の余白とスクロールを足した座標
	ShouldKeepTableHorizontalOverflow, // 矩形が外れても進んでいる横位置を残す
	ShouldKeepTableVerticalOverflow, // 矩形が外れても進んでいる縦位置を残す
	ShouldWrapTableCell, // 固定列幅を超えたセルだけ折り返す
	TABLE_AUTO_COLUMN_CLASS // 幅の指定が無い列の col に付けるクラス
} from './tableResize';

/**
 * リサイズ用クラスが載っているかを見る、ライブプレビュー CSS
 * テスト中は読み取るだけで、書き換えない
 */
const LIVE_PREVIEW_CSS    = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles/livePreview.css'), 'utf8');
/**
 * 下限の数値が実装とずれていないかを見る、tableResize のソース
 * テスト中は読み取るだけで、書き換えない
 */
const TABLE_RESIZE_SOURCE = readFileSync(fileURLToPath(new URL('./tableResize.ts', import.meta.url)), 'utf8');

describe('tableResize', () => {
	afterEach(() => {
		ClearTableLayouts();
		ClearTableScrollPositions();
	});

	it('表位置と列数でレイアウトキーを作る', () => {
		expect(GetTableLayoutKey(12, 3)).toBe('12:3');
	});

	it('列幅と行高を覚えて取り出す', () => {
		// 2 列の幅と 2 行の高さ。キー 10:2 に紐づく
		RememberTableLayout('10:2', {
			// 列幅。左から 80、120
			widths: [80, 120],
			// 行高。上から 40、48
			heights: [40, 48]
		});
		// 同じキーで取り出した幅と高さ
		expect(RecallTableLayout('10:2')).toEqual({
			// 覚えた列幅
			widths: [80, 120],
			// 覚えた行高
			heights: [40, 48]
		});
		ForgetTableLayout('10:2');
		expect(RecallTableLayout('10:2')).toBeUndefined();
	});

	it('結合セルでも列ごとの右端と幅を出す', () => {
		// 3 列をまたぐセルと、分割後の 1 列セル。右端は列ごとに揃う
		const BOXES = [
			{
				// またぎセルの開始列。先頭
				column: 0,
				// またぐ列数。右端は 3 列目の終わり
				colspan: 3,
				// 左端。表の左
				left: 0,
				// 3 列分の幅
				width: 300
			},
			{
				// 1 列目
				column: 0,
				// またがない
				colspan: 1,
				// 左端。表の左
				left: 0,
				// 1 列目の幅
				width: 90
			},
			{
				// 2 列目
				column: 1,
				// またがない
				colspan: 1,
				// 1 列目の右端
				left: 90,
				// 2 列目の幅
				width: 110
			},
			{
				// 3 列目
				column: 2,
				// またがない
				colspan: 1,
				// 2 列目の右端
				left: 200,
				// 3 列目の幅
				width: 100
			}
		];
		expect(ComputeColumnRightEdges(BOXES, 3)).toEqual([90, 200, 300]);
		expect(
			ComputeColumnWidths(
				[
					{
						// 3 列をまたぐセルの開始列
						column: 0,
						// またぐ列数。幅を等分する
						colspan: 3,
						// 左端。表の左
						left: 0,
						// 3 列分の幅。1 列あたり 100
						width: 300
					}
				],
				3
			)
		).toEqual([100, 100, 100]);
	});

	it('列と行の近い罫線を選ぶ', () => {
		// 列の方が近い。列 0 を選ぶ
		expect(
			ResolveTableResizeHit(
				{
					// 近い列。先頭
					index: 0,
					// ポインタからの距離。行より近い
					distance: 2
				},
				{
					// 近い行
					index: 1,
					// 列より遠い
					distance: 5
				}
			)
		).toEqual({
			// 選んだ軸。列
			kind: 'col',
			// 選んだ列
			index: 0
		});
		// 行の方が近い。行 1 を選ぶ
		expect(
			ResolveTableResizeHit(
				{
					// 近い列
					index: 0,
					// 行より遠い
					distance: 5
				},
				{
					// 近い行
					index: 1,
					// 列より近い
					distance: 2
				}
			)
		).toEqual({
			// 選んだ軸。行
			kind: 'row',
			// 選んだ行
			index: 1
		});
		// 行候補が無い。列だけを返す
		expect(
			ResolveTableResizeHit(
				{
					// 近い列。3 列目の罫線
					index: 2,
					// ポインタからの距離
					distance: 1
				},
				null
			)
		).toEqual({
			// 選んだ軸。列
			kind: 'col',
			// 選んだ列
			index: 2
		});
		// 列候補が無い。行だけを返す
		expect(
			ResolveTableResizeHit(null, {
				// 近い行。先頭
				index: 0,
				// ポインタからの距離
				distance: 1
			})
		).toEqual({
			// 選んだ軸。行
			kind: 'row',
			// 選んだ行
			index: 0
		});
		expect(ResolveTableResizeHit(null, null)).toBeNull();
	});

	it('列幅と行高の下限を適用する', () => {
		expect(ClampColumnWidth(10)).toBe(32);
		expect(ClampColumnWidth(80.4)).toBe(80);
		expect(ClampRowHeight(8)).toBe(24);
		expect(ClampRowHeight(40.6)).toBe(41);
	});

	it('全列に幅の指定があるときだけ表全体の幅を固定する', () => {
		expect(ResolveFixedTableWidth([120, 80], 2)).toBe(200);
		// 下限より細い列は、下限の 32px として合計する
		expect(ResolveFixedTableWidth([120, 10], 2)).toBe(152);
		// 列を消した後に残った余分な幅は合計に入れない
		expect(ResolveFixedTableWidth([120, 80, 60], 2)).toBe(200);
	});

	it('幅の指定が無い列があれば表全体の幅を固定しない', () => {
		// colwidths=120, の表。列を追加した直後の状態
		expect(ResolveFixedTableWidth([120, 0], 2)).toBeNull();
		// colwidths=120 のまま、ソースへ手で列を足した表
		expect(ResolveFixedTableWidth([120], 2)).toBeNull();
		expect(ResolveFixedTableWidth(undefined, 2)).toBeNull();
		expect(ResolveFixedTableWidth([], 0)).toBeNull();
	});

	it('親の余白とスクロール量を含む表位置を求める', () => {
		expect(ResolveTableRelativeOffset(64, 103, 0)).toBe(39);
		expect(ResolveTableRelativeOffset(64, 83, 20)).toBe(39);
	});

	it('表本体が表示幅を超えた場合だけ横スクロールを必要とする', () => {
		expect(IsTableHorizontallyOverflowing(26, 973, 1000)).toBe(false);
		expect(IsTableHorizontallyOverflowing(26, 974.5, 1000)).toBe(false);
		expect(IsTableHorizontallyOverflowing(26, 976, 1000)).toBe(true);
	});

	it('高さ制限があり表本体が表示高を超えた場合だけ縦スクロールを必要とする', () => {
		expect(IsTableHeightConstrained('none')).toBe(false);
		expect(IsTableHeightConstrained('')).toBe(false);
		expect(IsTableHeightConstrained('0px')).toBe(false);
		expect(IsTableHeightConstrained('720px')).toBe(true);
		expect(IsTableVerticallyOverflowing(26, 119, 146)).toBe(false);
		expect(IsTableVerticallyOverflowing(26, 120.5, 146)).toBe(false);
		expect(IsTableVerticallyOverflowing(26, 122, 146)).toBe(true);
	});

	it('フォーカスで先頭へ戻ったスクロールだけ、操作前の位置を保つ', () => {
		// 480px 進んでいた枠が、フォーカスで先頭へ戻った。元の位置を保つ
		expect(ResolveFocusedTableScroll(480, 0)).toBe(480);
		// 1px 以内の先頭も、同じ飛びとして戻す
		expect(ResolveFocusedTableScroll(480, 1)).toBe(480);
		// セルを見せるための少しの移動は、そのまま使う
		expect(ResolveFocusedTableScroll(480, 40)).toBe(40);
		// もともと先頭付近なら、フォーカス後の 0 をそのまま使う
		expect(ResolveFocusedTableScroll(48, 0)).toBe(0);
		// 数でない位置は、次の値が数ならそれを使う
		expect(ResolveFocusedTableScroll(Number.NaN, 12)).toBe(12);
	});

	it('すでにスクロールしている表は、矩形が外れても縦位置を維持する', () => {
		// 高さ制限が無い表は、中身が高くても縦スクロールにしない
		expect(ShouldKeepTableVerticalOverflow(false, true, 800, 200, 120)).toBe(false);
		// 矩形が枠を超えていれば、先頭にいても維持する
		expect(ShouldKeepTableVerticalOverflow(true, true, 200, 200, 0)).toBe(true);
		// 矩形は収まって見えても、中身が高く、すでに 120px 進んでいれば維持する
		expect(ShouldKeepTableVerticalOverflow(true, false, 800, 200, 120)).toBe(true);
		// 先頭にいる 1px 差では、縦スクロールを出さない
		expect(ShouldKeepTableVerticalOverflow(true, false, 201, 200, 0)).toBe(false);
		// 中身が表示高に収まっているなら、残っている位置は維持しない
		expect(ShouldKeepTableVerticalOverflow(true, false, 200, 200, 120)).toBe(false);
	});

	it('すでに横へ進んでいる表は、矩形が外れても横位置を維持する', () => {
		// 矩形が枠を超えていれば維持する
		expect(ShouldKeepTableHorizontalOverflow(true, 400, 400, 0)).toBe(true);
		// 中身が広く、すでに 80px 進んでいれば維持する
		expect(ShouldKeepTableHorizontalOverflow(false, 900, 400, 80)).toBe(true);
		// 先頭の 1px 差では横スクロールを出さない
		expect(ShouldKeepTableHorizontalOverflow(false, 401, 400, 0)).toBe(false);
	});

	it('表の開始位置ごとにスクロール位置を覚える', () => {
		RememberTableScroll('120', {
			// 横に 16px
			left: 16,
			// 縦に 480px
			top: 480
		});
		expect(RecallTableScroll('120')).toEqual({
			// 覚えた横位置
			left: 16,
			// 覚えた縦位置
			top: 480
		});
		// 空の開始位置は覚えず、他の表の位置も返さない
		RememberTableScroll('', {
			// 空キーには残さない横位置
			left: 4,
			// 空キーには残さない縦位置
			top: 8
		});
		expect(RecallTableScroll('')).toBeUndefined();
		expect(RecallTableScroll('999')).toBeUndefined();
	});

	it('表に編集領域の 40% 下限を付けない', () => {
		expect(LIVE_PREVIEW_CSS).not.toMatch(/\.cm-md-table\s*\{[^}]*min-width:\s*40%/s);
		expect(EXPORT_PREVIEW_CSS).not.toMatch(/\.cm-md-table\s*\{[^}]*min-width:\s*40%/s);
	});

	it('リサイズ対象軸を4px以上動かした場合だけドラッグとして扱う', () => {
		expect(TABLE_RESIZE_DRAG_THRESHOLD_PX).toBe(4);
		// 列方向は 3px。閾値 4px 未満なのでドラッグにしない
		expect(
			HasTableResizePointerMoved(
				{
					// 動かしている軸。列
					kind: 'col',
					// 対象の列。先頭
					index: 0
				},
				{
					// 開始の横位置
					x: 100,
					// 開始の縦位置。縦の移動は列の判定に使わない
					y: 100
				},
				{
					// 現在の横位置。開始から 3px
					x: 103,
					// 現在の縦位置。横だけを見る
					y: 140
				}
			)
		).toBe(false);
		// 列方向が 4px。ドラッグとして扱う
		expect(
			HasTableResizePointerMoved(
				{
					// 動かしている軸。列
					kind: 'col',
					// 対象の列。先頭
					index: 0
				},
				{
					// 開始の横位置
					x: 100,
					// 開始の縦位置
					y: 100
				},
				{
					// 現在の横位置。開始から 4px
					x: 104,
					// 現在の縦位置。動いていない
					y: 100
				}
			)
		).toBe(true);
		// 行方向は 3px。閾値未満
		expect(
			HasTableResizePointerMoved(
				{
					// 動かしている軸。行
					kind: 'row',
					// 対象の行。先頭
					index: 0
				},
				{
					// 開始の横位置。横の移動は行の判定に使わない
					x: 100,
					// 開始の縦位置
					y: 100
				},
				{
					// 現在の横位置
					x: 140,
					// 現在の縦位置。開始から 3px
					y: 103
				}
			)
		).toBe(false);
		// 行方向が上へ 4px。ドラッグとして扱う
		expect(
			HasTableResizePointerMoved(
				{
					// 動かしている軸。行
					kind: 'row',
					// 対象の行。先頭
					index: 0
				},
				{
					// 開始の横位置。動いていない
					x: 100,
					// 開始の縦位置
					y: 100
				},
				{
					// 現在の横位置
					x: 100,
					// 現在の縦位置。開始から上へ 4px
					y: 96
				}
			)
		).toBe(true);
	});

	it('セル編集中のリサイズ開始時にフォーカスを外さない', () => {
		expect(TABLE_RESIZE_SOURCE).not.toMatch(/activeElement\.blur\(\)/);
	});

	it('行高変更では未保存の列幅を固定レイアウトへ取り込まない', () => {
		// 測った列幅と行高。まだどちらの軸も保存していない
		const MEASURED = {
			// 測った列幅。行の変更では固定レイアウトへ入れない
			widths: [100, 120],
			// 測った行高
			heights: [40, 48]
		};
		// 行を動かしている。未保存の列幅は捨てる
		expect(
			ResolveActiveTableResizeLayout(
				{
					// 動かしている軸。行
					kind: 'row',
					// 対象の行。2 行目
					index: 1
				},
				MEASURED,
				false,
				false
			)
		).toEqual({
			// 列幅は未保存なので持たない
			widths: undefined,
			// 動かしている行高だけ残す
			heights: [40, 48]
		});
		// 列を動かしている。未保存の行高は捨てる
		expect(
			ResolveActiveTableResizeLayout(
				{
					// 動かしている軸。列
					kind: 'col',
					// 対象の列。2 列目
					index: 1
				},
				MEASURED,
				false,
				false
			)
		).toEqual({
			// 動かしている列幅だけ残す
			widths: [100, 120],
			// 行高は未保存なので持たない
			heights: undefined
		});
	});

	it('既に保存済みの列幅・行高は別軸の変更中も維持する', () => {
		// 測った列幅と行高。別軸はすでに保存済み
		const MEASURED = {
			// 保存済みの列幅。行を動かしても残す
			widths: [100, 120],
			// 保存済みの行高。列を動かしても残す
			heights: [40, 48]
		};
		// 行を動かしても、保存済みの列幅は残す
		expect(
			ResolveActiveTableResizeLayout(
				{
					// 動かしている軸。行
					kind: 'row',
					// 対象の行。2 行目
					index: 1
				},
				MEASURED,
				true,
				false
			)
		).toEqual({
			// 保存済みの列幅
			widths: [100, 120],
			// 動かしている行高
			heights: [40, 48]
		});
		// 列を動かしても、保存済みの行高は残す
		expect(
			ResolveActiveTableResizeLayout(
				{
					// 動かしている軸。列
					kind: 'col',
					// 対象の列。2 列目
					index: 1
				},
				MEASURED,
				false,
				true
			)
		).toEqual({
			// 動かしている列幅
			widths: [100, 120],
			// 保存済みの行高
			heights: [40, 48]
		});
	});

	it('固定列幅から実際にはみ出すセルだけを折り返す', () => {
		expect(ShouldWrapTableCell(88, 88)).toBe(false);
		expect(ShouldWrapTableCell(89, 88)).toBe(false);
		expect(ShouldWrapTableCell(90, 88)).toBe(true);
	});

	it('CodeMirror Widget 前後の表余白を0.5行分にする', () => {
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap,[\s\S]*?div\.cm-md-html-table-wrap\s*\{[^}]*margin:\s*-0\.7em 0;[^}]*overflow-y:\s*hidden;/s);
	});

	it('テーブルWidgetの末尾へ重なる改行記号を非表示にする', () => {
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-line\.cm-eol-marker-line:has\(> \.cm-md-table-wrap\)::after,[\s\S]*?\.cm-line\.cm-eol-marker-line:has\(> \.cm-md-html-table-wrap\)::after\s*\{[^}]*content:\s*none;/s);
	});

	it('幅の指定が無い列の最低幅を、ライブプレビューと HTML 出力で同じ値にする', () => {
		// 最低幅の規則。両方の CSS に同じ宣言がある
		const RULE = new RegExp(`\\.cm-md-table \\.${TABLE_AUTO_COLUMN_CLASS}\\s*\\{\\s*min-width:\\s*calc\\(1\\.4em \\+ 3ic \\+ 2ch \\+ 1px\\);\\s*font-weight:\\s*600;\\s*\\}`);
		expect(LIVE_PREVIEW_CSS).toMatch(RULE);
		expect(EXPORT_PREVIEW_CSS).toMatch(RULE);
	});

	it('列ごとの罫線ハンドルを14pxで置く', () => {
		expect(TABLE_RESIZE_HANDLE_PX).toBe(14);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-col-resizer\s*\{[^}]*width:\s*14px;/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-row-resizer\s*\{[^}]*height:\s*14px;/s);
	});

	it('長い表は表示中の編集領域幅で横スクロールする', () => {
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap,[\s\S]*?max-width:\s*var\(--tms-mde-table-max-width,\s*100%\);/);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-html-table-wrap\s*\{[^}]*overflow-x:\s*auto;/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-html-table-wrap\s*\{[^}]*overflow-y:\s*hidden;/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap\s*\{[^}]*overflow-x:\s*hidden;/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap\.cm-md-table-horizontal-overflow,[\s\S]*?overflow-x:\s*auto;/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap\.cm-md-table-vertical-overflow,[\s\S]*?div\.cm-md-html-table-wrap\.cm-md-table-vertical-overflow\s*\{[^}]*overflow-y:\s*auto;/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap,[\s\S]*?div\.cm-md-html-table-wrap\s*\{[^}]*overflow-anchor:\s*none;/s);
	});

	it('行列選択ヘッダーの余白は表示中だけ確保する', () => {
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap\.cm-md-table-structure-controls-visible\s*\{[^}]*max-width:\s*max\(0px,\s*calc\([^}]*padding-top:\s*26px;[^}]*padding-left:\s*26px;/s);
		expect(LIVE_PREVIEW_CSS).not.toMatch(/\.cm-md-table-has-structure-controls/);
	});

	it('行列選択ヘッダーを出しても表本体は動かず、ヘッダーは上と左へ重なる', () => {
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap\.cm-md-table-structure-controls-visible\s*\{[^}]*margin-top:\s*calc\(-0\.7em - var\(--tms-mde-table-structure-lift-top,\s*26px\)\);/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap\.cm-md-table-structure-controls-visible\s*\{[^}]*margin-left:\s*calc\(var\(--tms-mde-table-structure-lift-left,\s*26px\) \* -1\);/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/div\.cm-md-table-wrap\.cm-md-table-structure-controls-visible\s*\{[^}]*max-width:\s*max\(0px,\s*calc\(var\(--tms-mde-table-max-width,\s*100%\) - 26px \+ var\(--tms-mde-table-structure-lift-left,\s*26px\)\)\);/s);
	});

	it('HTML出力でも表本体を縮めずラッパーで横スクロールする', () => {
		expect(EXPORT_PREVIEW_CSS).toMatch(/\.cm-md-table-wrap,[\s\S]*?\.cm-md-html-table-wrap\s*\{[^}]*width:\s*max-content;[^}]*max-width:\s*100%;[^}]*overflow-x:\s*auto;/s);
		expect(EXPORT_PREVIEW_CSS).toMatch(/\.cm-md-table\s*\{[^}]*width:\s*max-content;[^}]*line-height:\s*1\.4;/s);
		expect(EXPORT_PREVIEW_CSS).not.toMatch(/\.cm-md-table\s*\{[^}]*max-width:\s*100%;/s);
	});

	it('HTML出力のノート幅を表示領域へ追従させる', () => {
		expect(EXPORT_PREVIEW_CSS).toMatch(/\.tms-mde-export\s*\{[^}]*box-sizing:\s*border-box;[^}]*width:\s*100%;/s);
		expect(EXPORT_PREVIEW_CSS).not.toMatch(/\.tms-mde-export\s*\{[^}]*max-width:\s*52rem;/s);
	});

	it('固定列幅からはみ出すセルだけを列内で折り返す', () => {
		expect(LIVE_PREVIEW_CSS).not.toMatch(/\.cm-md-table\.is-resized th/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-cell-wrap\s*\{[^}]*white-space:\s*pre-wrap;/s);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-cell-wrap\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
	});
});
