/**
 * 表示倍率の範囲、キー判定、倍率を掛けたフォントサイズを検証する
 * @file
 */

import { describe, expect, it, beforeEach } from 'vitest';
import { AdjustUiZoom, ComputeZoomedFontSize, FormatUiZoomPercent, GetUiZoom, HandleUiZoomKeydown, IsUiZoomInKey, IsUiZoomOutKey, SetUiZoom, UI_ZOOM_MAX, UI_ZOOM_MIN } from './uiZoom';

describe('uiZoom', () => {
	beforeEach(() => {
		SetUiZoom(1);
	});

	it('setUiZoom は範囲内にクランプする', () => {
		expect(SetUiZoom(UI_ZOOM_MIN - 0.5)).toBe(true);
		expect(GetUiZoom()).toBe(UI_ZOOM_MIN);

		expect(SetUiZoom(UI_ZOOM_MAX + 1)).toBe(true);
		expect(GetUiZoom()).toBe(UI_ZOOM_MAX);
	});

	it('adjustUiZoom は 0.1 刻みで増減する', () => {
		expect(AdjustUiZoom(0.1)).toBe(true);
		expect(GetUiZoom()).toBe(1.1);
	});

	it('computeZoomedFontSize はベースサイズに倍率を掛ける', () => {
		SetUiZoom(1.2);
		expect(ComputeZoomedFontSize(15)).toBe(18);
	});

	it('formatUiZoomPercent はパーセント表記を返す', () => {
		expect(FormatUiZoomPercent(1)).toBe('100%');
		expect(FormatUiZoomPercent(1.1)).toBe('110%');
		expect(FormatUiZoomPercent(0.5)).toBe('50%');
	});

	it('isUiZoomInKey / isUiZoomOutKey を判定する', () => {
		expect(IsUiZoomInKey({ ctrlKey: true, altKey: false, key: '=' } as KeyboardEvent)).toBe(true);
		expect(IsUiZoomOutKey({ ctrlKey: true, altKey: false, key: '-' } as KeyboardEvent)).toBe(true);
		expect(
			IsUiZoomOutKey({
				ctrlKey: true,
				altKey: false,
				shiftKey: true,
				key: '_'
			} as KeyboardEvent)
		).toBe(false);
	});

	it('handleUiZoomKeydown は Ctrl+= でズームインする', () => {
		// Ctrl+= のキーの入力のモック
		const EVENT = {
			ctrlKey: true,
			altKey: false,
			shiftKey: false,
			key: '=',
			/**
			 * 既定のキー処理を抑止する（テスト用スタブ）
			 */
			preventDefault() {}
		} as KeyboardEvent;

		expect(HandleUiZoomKeydown(EVENT)).toBe(true);
		expect(GetUiZoom()).toBe(1.1);
	});
});
