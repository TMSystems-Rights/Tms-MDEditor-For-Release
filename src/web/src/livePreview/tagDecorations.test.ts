/**
 * プレビュー行の `#` タグが、文字種と除外構文で装飾される範囲を検証する
 * 装飾の有無は文字列で比較し、DOM は作らない
 * @file
 */
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { CollectSourceLineNumbers } from './cursorLine';
import { CollectTagDecorationEntries } from './tagDecorations';

/**
 * テスト用の文書から、タグ装飾が付いた文字列を順に返す
 * カーソル位置でソース行を作り、その行は装飾対象から外れる
 * @param doc - Markdown 全文
 * @param anchor - カーソル位置。省略時は文書先頭で、先頭行はソース表示になる
 * @returns 装飾範囲の文字列。該当が無ければ空
 */
function CollectDecoratedTags(doc: string, anchor = 0): string[] {
	// カーソル行をソース表示にする状態。その行のタグは装飾しない
	const STATE        = EditorState.create({
		// タグを含む本文
		doc,
		// ソース行になるカーソル。省略時は文書先頭
		selection: { anchor },
		// タグの構文木を作る Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
	// 装飾から外すソース行。カーソルがある行
	const SOURCE_LINES = CollectSourceLineNumbers(STATE);

	return CollectTagDecorationEntries(STATE, SOURCE_LINES).map((entry) => STATE.doc.sliceString(entry.from, entry.to));
}

describe('tagDecorations', () => {
	it('日本語・Unicode句読点・末尾スラッシュを含む階層タグを装飾する', () => {
		// 先頭行はカーソルが無くても、装飾対象の階層タグを含む本文
		const DOC = ['active', '#一般/TODO と #システム開発/030_開発環境構築/020_サーバ構築', '#一般/スタディ/入門（初心者）', '#一般/金融/', '#一般/金融/クレジットカード/Amex/セゾンコバルト・ビジネス'].join('\n');

		expect(CollectDecoratedTags(DOC)).toEqual(['#一般/TODO', '#システム開発/030_開発環境構築/020_サーバ構築', '#一般/スタディ/入門（初心者）', '#一般/金融/', '#一般/金融/クレジットカード/Amex/セゾンコバルト・ビジネス']);
	});

	it('英数字・区切り記号・Unicode記号を含むタグを装飾する', () => {
		// 英数字と区切り、絵文字を含むタグ。先頭行はソース行にしない
		const DOC = 'active\n#camelCase #snake_case #kebab-case #inbox/to-read #todo✅';

		expect(CollectDecoratedTags(DOC)).toEqual(['#camelCase', '#snake_case', '#kebab-case', '#inbox/to-read', '#todo✅']);
	});

	it('数字だけ・先頭スラッシュ・見出し・単語途中・エスケープ済み候補は装飾しない', () => {
		// 数字だけ、先頭スラッシュ、見出し、単語途中、エスケープ。いずれもタグにしない
		const DOC = 'active\n#1984\n#/child\n# Heading\ntext#tag\n\\#escaped';

		expect(CollectDecoratedTags(DOC)).toEqual([]);
	});

	it('インラインコード・フェンスコード・リンク先・YAML内は装飾しない', () => {
		// YAML、コード、リンク先を含む本文。visible だけが装飾対象
		const DOC    = ['---', 'tags: #frontmatter', '---', 'active', '`#code` [label](#destination) #visible', '```text', '#fenced', '```'].join('\n');
		// active の位置。この行をソース行にして、前後の除外を見る
		const ANCHOR = DOC.indexOf('active');

		expect(CollectDecoratedTags(DOC, ANCHOR)).toEqual(['#visible']);
	});

	it('カーソルのあるソース表示行は装飾しない', () => {
		// 1 行目がソース、2 行目がプレビューになる本文
		const DOC    = '#source\n#preview';
		// 1 行目のタグ上。この行だけ装飾から外れる
		const ANCHOR = DOC.indexOf('#source');

		expect(CollectDecoratedTags(DOC, ANCHOR)).toEqual(['#preview']);
	});
});
