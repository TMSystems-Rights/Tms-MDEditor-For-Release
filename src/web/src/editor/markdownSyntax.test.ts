/**
 * 独自記法のノード名と、コールアウト種別の正規化を検証する
 * 描画は持たず、構文木のノード名と関数の戻り値だけを見る
 * @file
 */
import { EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from './createTmsMarkdown';
import { FoldDefaultFromMark, NormalizeCalloutType } from './markdownSyntax';

/**
 * TMS の Markdown サポートを有効にした EditorState を作る
 * @param doc - 構文木を作る Markdown 本文
 * @returns 言語サポートだけを付けた状態
 */
function CreateState(doc: string): EditorState {
	return EditorState.create({
		// 構文木を作る本文。選択は先頭
		doc,
		// 独自記法のノードを得る Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
}

/**
 * 構文木に含まれるノード名を、出現順に返す
 * @param state - 走査する状態
 * @returns ノード名の配列。同じ名前が複数回出ることがある
 */
function CollectNodeNames(state: EditorState): string[] {
	// 出現順のノード名。同じ名前が複数回入ることがある
	const NAMES: string[] = [];
	syntaxTree(state).iterate({
		/**
		 * ノード名を出現順に集める。子も続ける
		 * @param node - 走査中のノード
		 * @param node.name - Lezer のノード名
		 */
		enter(node) {
			// 子も含めて、見たノード名を順に積む
			NAMES.push(node.name);
		}
	});
	return NAMES;
}

describe('markdownSyntax', () => {
	it('normalizeCalloutType は別名を正規化し未知は note にする', () => {
		expect(NormalizeCalloutType('warning')).toBe('warning');
		expect(NormalizeCalloutType('TIP')).toBe('tip');
		expect(NormalizeCalloutType('done')).toBe('success');
		expect(NormalizeCalloutType('check')).toBe('success');
		expect(NormalizeCalloutType('summary')).toBe('abstract');
		expect(NormalizeCalloutType('unknown')).toBe('note');
	});

	it('==ハイライト== を Highlight ノードとしてパースする', () => {
		// == で囲んだ断片を含む構文木のノード名
		const NAMES = CollectNodeNames(CreateState('see ==marked== text'));
		expect(NAMES).toContain('Highlight');
		expect(NAMES).toContain('HighlightMark');
	});

	it('文書先頭の YAML フロントマターを専用ブロックとしてパースする', () => {
		// 先頭の --- が水平線や Setext にならない文書のノード名
		const NAMES = CollectNodeNames(CreateState(['---', 'fileClass: 問題点一覧管理票FileClass', 'プロジェクト名: TMS-MDEditor', '---', '', '# 本文'].join('\n')));

		expect(NAMES).toContain('YamlFrontMatter');
		expect(NAMES).toContain('YamlFrontMatterMark');
		expect(NAMES).toContain('YamlFrontMatterContent');
		expect(NAMES).not.toContain('HorizontalRule');
		expect(NAMES).not.toContain('SetextHeading1');
		expect(NAMES).not.toContain('SetextHeading2');
	});

	it('[[内部リンク]] を WikiLink ノードとしてパースする', () => {
		// 内部リンクを 1 つ含む文書
		const STATE = CreateState('go [[Page Name]] now');
		// その構文木のノード名。ページ名と括弧が別ノードになる
		const NAMES = CollectNodeNames(STATE);
		expect(NAMES).toContain('WikiLink');
		expect(NAMES).toContain('WikiLinkPage');
		expect(NAMES).toContain('WikiLinkMark');
	});

	it('![[embed.png]] を WikiEmbed ノードとしてパースする', () => {
		// 埋め込み記法のノード名。通常の画像ノードにはしない
		const NAMES = CollectNodeNames(CreateState('see ![[embed.png]] here'));
		expect(NAMES).toContain('WikiEmbed');
		expect(NAMES).toContain('WikiEmbedPath');
		expect(NAMES).toContain('WikiEmbedMark');
		expect(NAMES).not.toContain('Image');
	});

	it('コールアウトの [!type] を CalloutMark としてパースする', () => {
		// 引用の中にコールアウト種別がある文書
		const STATE = CreateState('> [!warning] Be careful');
		// そのノード名。種別と引用が両方出る
		const NAMES = CollectNodeNames(STATE);
		expect(NAMES).toContain('CalloutMark');
		expect(NAMES).toContain('CalloutType');
		expect(NAMES).toContain('Blockquote');
	});

	it('[!info]- は折りたたみ記号を含めてパースする', () => {
		// 折りたたみ記号 - 付きのコールアウト
		const STATE = CreateState('> [!info]- title');
		// そのノード名。折りたたみ記号が別ノードになる
		const NAMES = CollectNodeNames(STATE);
		expect(NAMES).toContain('CalloutFoldMark');
		expect(FoldDefaultFromMark('-')).toBe('collapsed');
		expect(FoldDefaultFromMark('+')).toBe('expanded');
		expect(FoldDefaultFromMark(undefined)).toBe('none');

		// CalloutMark の文字列。見つからなければ空のまま
		let foldText = '';
		syntaxTree(STATE).iterate({
			/**
			 * CalloutMark の本文を控える
			 * @param node - 走査中のノード
			 * @param node.name - Lezer のノード名。CalloutMark のときだけ本文を控える
			 * @param node.from - ノード先頭の文書オフセット（含む）
			 * @param node.to - ノード末尾の文書オフセット（含まない）
			 */
			enter(node) {
				// コールアウト印のノードだけ本文を控える。種別ノードは含めない
				if (node.name === 'CalloutMark') {
					// 印全体。折りたたみ記号 - まで含む
					foldText = STATE.doc.sliceString(node.from, node.to);
				}
			}
		});
		expect(foldText).toBe('[!info]-');
	});

	it('コールアウト内のフェンスコードを FencedCode としてパースする', () => {
		// バッククォート 3 つ。ソース上のフェンスとテンプレートが衝突しないように作る
		const FENCE = String.fromCharCode(96, 96, 96);
		// コールアウトの中にフェンスがある文書
		const STATE = CreateState(['> [!info]- info', `> ${FENCE}`, '> hello', `> ${FENCE}`].join('\n'));
		// そのノード名。引用の中でもフェンスとして残る
		const NAMES = CollectNodeNames(STATE);
		expect(NAMES).toContain('FencedCode');
		expect(NAMES).toContain('CodeText');
	});
});
