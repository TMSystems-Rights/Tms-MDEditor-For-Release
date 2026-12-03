/**
 * ドラッグデータがファイルを含むかの判定を確認する
 * @file
 */
import { describe, expect, it } from 'vitest';
import { IsFileDrag } from './dragDrop';

describe('dragDrop utils', () => {
	it('detects file drag from dataTransfer types', () => {
		expect(IsFileDrag({ types: ['Files'] } as unknown as DataTransfer)).toBe(true);
		expect(IsFileDrag({ types: ['text/plain'] } as unknown as DataTransfer)).toBe(false);
		expect(IsFileDrag(null)).toBe(false);
	});
});
