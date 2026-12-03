/**
 * タブ要素がフォーカスを取らず、ドラッグできることを検証する
 * @file
 */

import { describe, expect, it } from 'vitest';
import { CreateDraggableTabElement } from './tabElement';

describe('createDraggableTabElement', () => {
	it('フォーカスを奪わない div をネイティブドラッグ可能なタブとして生成する', () => {
		// setAttribute が記録する属性。生成後に role と aria-selected を見る
		const ATTRIBUTES = new Map<string, string>();
		// 生成直後の div モック。tabIndex は 0、draggable は false から書き換わる
		const ELEMENT    = {
			// 生成直後の tabindex。関数が -1 へ変える
			tabIndex: 0,
			// 生成直後はドラッグ不可。関数が true へ変える
			draggable: false,
			/**
			 * 属性値を記録する
			 * @param name - 属性名
			 * @param value - 記録する値
			 */
			setAttribute(name: string, value: string) {
				ATTRIBUTES.set(name, value);
			}
		} as unknown as HTMLDivElement;

		// createElement が受けたタグ名。空のままなら生成していない
		let createdTagName = '';
		// createElement だけを持つ document。実 DOM ではない
		const DOCUMENT_REF = {
			/**
			 * 生成対象のタグ名を記録する
			 * @param tagName - 要求されたタグ名
			 * @returns テストが用意した要素
			 */
			createElement(tagName: string) {
				createdTagName = tagName;
				return ELEMENT;
			}
		} as unknown as Pick<Document, 'createElement'>;

		expect(CreateDraggableTabElement(DOCUMENT_REF, true)).toBe(ELEMENT);
		expect(createdTagName).toBe('div');
		expect(ELEMENT.tabIndex).toBe(-1);
		expect(ELEMENT.draggable).toBe(true);
		expect(ATTRIBUTES.get('role')).toBe('tab');
		expect(ATTRIBUTES.get('aria-selected')).toBe('true');
	});
});
