/**
 * 表メニューの有効状態が、カーソル位置と編集可否で変わることを検証する
 * @file
 */

import { describe, expect, it } from 'vitest';
import { BuildTableMenuEnabledState, type TableMenuRuntimeContext } from './tableMenu';

/** 表の外にいるライブプレビューのカーソル。各テストが必要な項目だけ上書きする */
const BASE: TableMenuRuntimeContext = {
	hasView: true,
	viewMode: 'live-preview',
	readOnly: false,
	inMarkdownTable: false,
	structure: null,
	cells: null
};

describe('buildTableMenuEnabledState', () => {
	it('表外のライブプレビューでは新規表だけを有効にする', () => {
		// メニューの各項目の有効と無効
		const STATE = BuildTableMenuEnabledState(BASE);
		expect(STATE.insertTable).toBe(true);
		expect(STATE.insertTableRowsBefore).toBe(false);
		expect(STATE.alignTableCellLeft).toBe(false);
	});

	it('選択行の境界条件を行メニューへ反映する', () => {
		// メニューの各項目の有効と無効
		const STATE = BuildTableMenuEnabledState({
			...BASE,
			inMarkdownTable: true,
			structure: {
				axis: 'row',
				canDelete: true,
				canMovePrevious: false,
				canMoveNext: true
			}
		});
		expect(STATE.insertTable).toBe(false);
		expect(STATE.insertTableRowsBefore).toBe(true);
		expect(STATE.deleteTableRows).toBe(true);
		expect(STATE.moveTableRowsUp).toBe(false);
		expect(STATE.moveTableRowsDown).toBe(true);
		expect(STATE.insertTableColumnsBefore).toBe(false);
		expect(STATE.alignTableColumnLeft).toBe(false);
	});

	it('列選択では列の揃えを有効にする', () => {
		// メニューの各項目の有効と無効
		const STATE = BuildTableMenuEnabledState({
			...BASE,
			// 表の中
			inMarkdownTable: true,
			// 先頭以外の列を 1 つ選んでいる
			structure: {
				// 列を選んでいる
				axis: 'column',
				// 削除できる
				canDelete: true,
				// 左へ動かせる
				canMovePrevious: true,
				// 右端なので右へは動かせない
				canMoveNext: false
			}
		});
		expect(STATE.alignTableColumnLeft).toBe(true);
		expect(STATE.alignTableColumnCenter).toBe(true);
		expect(STATE.alignTableColumnRight).toBe(true);
		expect(STATE.alignTableCellLeft).toBe(false);
	});

	it('セル範囲では配置と可能な結合操作を有効にする', () => {
		// メニューの各項目の有効と無効
		const STATE = BuildTableMenuEnabledState({
			...BASE,
			inMarkdownTable: true,
			cells: { canMerge: true, canUnmerge: false }
		});
		expect(STATE.mergeTableCells).toBe(true);
		expect(STATE.unmergeTableCells).toBe(false);
		expect(STATE.alignTableCellCenter).toBe(true);
		expect(STATE.valignTableCellBottom).toBe(true);
		expect(STATE.alignTableColumnRight).toBe(true);
	});

	it.each([
		{ viewMode: 'source' as const, readOnly: false },
		{ viewMode: 'live-preview' as const, readOnly: true }
	])('編集不能時は全項目を無効にする: $viewMode readOnly=$readOnly', ({ viewMode, readOnly }) => {
		// メニューの各項目の有効と無効
		const STATE = BuildTableMenuEnabledState({
			...BASE,
			viewMode,
			readOnly,
			structure: { axis: 'column', canDelete: true, canMovePrevious: true, canMoveNext: true },
			cells: { canMerge: true, canUnmerge: true }
		});
		expect(Object.values(STATE).every((enabled) => !enabled)).toBe(true);
	});
});
