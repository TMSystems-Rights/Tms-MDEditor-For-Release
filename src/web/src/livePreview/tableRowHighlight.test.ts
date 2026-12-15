/**
 * 表の行マーカー（`<tms-mark-success />` など）が、本体行のクラスになり、セルの表示から消えることを検証する
 * @file
 */
import { syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { ExtractTableData, TableCellNodesToPlainText, type TableData } from './tableWidget';
import { ApplyTableRowHighlightClasses, IsTableRowMarkerTag, SyncTableRowHighlightForCell, TABLE_ROW_HIGHLIGHT_CLASSES } from './tableRowHighlight';

/**
 * Markdown の表を 1 つ含む本文から、表データを取り出す
 * @param doc - 表を含む本文。最初の表だけを読む
 * @returns 最初の表のデータ
 * @throws {Error} 本文に表が無い
 */
function ExtractFirstTable(doc: string): TableData {
	// TMS の Markdown 構文で解析した状態。キャレットは先頭
	const STATE                  = EditorState.create({
		// 解析する本文
		doc,
		// 表と HTML タグを解析する構文
		extensions: [CreateTmsMarkdownSupport()]
	});
	// 最初に見つかった Table ノード。無ければ null のまま
	let table: SyntaxNode | null = null;
	syntaxTree(STATE).iterate({
		/**
		 * @param ref - 走査中のノード
		 * @returns 表を見つけたら子の走査を止めるため false。見つかるまでは値を返さない
		 */
		enter(ref) {
			// 最初の表だけを覚え、それより後は探さない
			if (!table && ref.name === 'Table') {
				table = ref.node;
				return false;
			}
		}
	});
	// 表が無い本文はテストの前提が崩れている
	if (!table) {
		throw new Error('表が見つからない');
	}

	return ExtractTableData(STATE, table);
}

/**
 * classList だけを持つ、行（tr）のモック
 * 実 DOM ではなく、クラスの付け外しだけを Set で模す
 */
type RowMock = {
	/** 付いているクラス。初期値はテストごとに決める */
	names: Set<string>;
	/** Element.classList のうち、remove と add だけを模したもの */
	classList: {
		/** 渡したクラスを外す */
		remove: (...names: string[]) => void;
		/** 渡したクラスを付ける */
		add: (...names: string[]) => void;
	};
};

/**
 * classList の付け外しだけを模した行を作る
 * @param initial - 最初から付いているクラス
 * @returns 行のモック
 */
function CreateRowMock(initial: string[]): RowMock {
	// 付いているクラス。remove と add がこの Set を書き換える
	const NAMES = new Set(initial);
	// 行のモック。names を見て結果を確かめる
	return {
		// 付いているクラス
		names: NAMES,
		// remove と add だけの classList
		classList: {
			/**
			 * @param names - 外すクラス
			 */
			remove(...names: string[]) {
				names.forEach((name) => NAMES.delete(name));
			},
			/**
			 * @param names - 付けるクラス
			 */
			add(...names: string[]) {
				names.forEach((name) => NAMES.add(name));
			}
		}
	};
}

describe('tableRowHighlight', () => {
	it('どの列に書いた自己閉じのマーカーでも、その本体行だけにクラスを付ける', () => {
		// 2 行目の 2 列目にだけ成功のマーカーを書いた表
		const DATA = ExtractFirstTable('| 名前 | 結果 |\n| --- | --- |\n| A | 未実施 |\n| B | 完了<tms-mark-success /> |\n');
		expect(DATA.rowHighlightClasses).toEqual([[], ['tms-highlight-row-success']]);
	});

	it('マーカーはセルの表示から消え、ソースには残す', () => {
		// 先頭列に警告のマーカーを書いた表
		const DATA = ExtractFirstTable('| 名前 |\n| --- |\n| <tms-mark-warn />注意 |\n');
		expect(TableCellNodesToPlainText(DATA.rows[0]![0]!)).toBe('注意');
		expect(DATA.rowSources[0]![0]!.text).toBe('<tms-mark-warn />注意');
	});

	it('開始タグと閉じタグの形でも行にクラスを付け、閉じタグも表示から消す', () => {
		// 開始タグと閉じタグで書いたエラーのマーカー
		const DATA = ExtractFirstTable('| 名前 |\n| --- |\n| <tms-mark-error></tms-mark-error>失敗 |\n');
		expect(DATA.rowHighlightClasses).toEqual([['tms-highlight-row-error']]);
		expect(TableCellNodesToPlainText(DATA.rows[0]![0]!)).toBe('失敗');
	});

	it('インラインコードの中に書いたマーカーは数えず、文字のまま表示する', () => {
		// 書き方の例として、コードの中にマーカーを書いた表
		const DATA = ExtractFirstTable('| 書き方 |\n| --- |\n| `<tms-mark-info />` |\n');
		expect(DATA.rowHighlightClasses).toEqual([[]]);
		expect(TableCellNodesToPlainText(DATA.rows[0]![0]!)).toBe('<tms-mark-info />');
	});

	it('1 つの行に複数のマーカーがあるときは、定義の順で重複なく付ける', () => {
		// 情報、成功、情報の順に書いた行
		const DATA = ExtractFirstTable('| A | B |\n| --- | --- |\n| <tms-mark-info />x | <tms-mark-success /><tms-mark-info /> |\n');
		expect(DATA.rowHighlightClasses).toEqual([['tms-highlight-row-success', 'tms-highlight-row-info']]);
	});

	it('見出し行のマーカーは表示から消すが、本体行のクラスにはしない', () => {
		// 見出しにだけマーカーを書いた表
		const DATA = ExtractFirstTable('| 名前<tms-mark-success /> |\n| --- |\n| A |\n');
		expect(DATA.rowHighlightClasses).toEqual([[]]);
		expect(TableCellNodesToPlainText(DATA.headers[0]!)).toBe('名前');
	});

	it('行マーカーの要素名だけを判定し、ほかのタグは対象にしない', () => {
		expect(IsTableRowMarkerTag('<tms-mark-success />')).toBe(true);
		expect(IsTableRowMarkerTag('</tms-mark-warn>')).toBe(true);
		expect(IsTableRowMarkerTag('<span class="x">')).toBe(false);
		expect(IsTableRowMarkerTag('<tms-mark-unknown />')).toBe(false);
	});

	it('行のクラスを付け直すとき、前回の行マーカーのクラスだけを外す', () => {
		// 前回の成功と、行マーカー以外のクラスが付いた行
		const ROW = CreateRowMock(['tms-highlight-row-success', 'other']);
		ApplyTableRowHighlightClasses(ROW as never, ['tms-highlight-row-error']);
		expect([...ROW.names].sort()).toEqual(['other', 'tms-highlight-row-error']);
		ApplyTableRowHighlightClasses(ROW as never, []);
		expect([...ROW.names]).toEqual(['other']);
		expect(TABLE_ROW_HIGHLIGHT_CLASSES).toHaveLength(4);
	});

	it('セルから行を付け直すのは本体行だけで、親の無いセルでは何もしない', () => {
		// 見出しのセルの親になる行。付け直されないはず
		const HEADER_ROW = CreateRowMock([]);
		// 本体 1 行目のセルの親になる行
		const BODY_ROW   = CreateRowMock([]);
		// 本体行ごとのクラス。1 行目だけ情報
		const CLASSES    = [['tms-highlight-row-info']];
		SyncTableRowHighlightForCell({ parentElement: HEADER_ROW } as never, 0, CLASSES);
		SyncTableRowHighlightForCell({ parentElement: BODY_ROW } as never, 1, CLASSES);
		SyncTableRowHighlightForCell({ parentElement: null } as never, 1, CLASSES);
		expect([...HEADER_ROW.names]).toEqual([]);
		expect([...BODY_ROW.names]).toEqual(['tms-highlight-row-info']);
	});
});
