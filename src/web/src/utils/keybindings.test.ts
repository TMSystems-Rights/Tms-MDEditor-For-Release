/**
 * ショートカットの正規化、一致、競合、Windows の予約キーを検証する
 * @file
 */

import { describe, expect, it } from 'vitest';
import { FindShortcutConflicts, IsKnownWindowsReservedShortcut, MatchesShortcut, NormalizeShortcut, ShortcutFromKeyboardEvent } from './keybindings';

/**
 * テスト用のキーボードイベントを、指定したキーと修飾だけ埋めて作る
 * @param partial - key は押した文字、ctrlKey / shiftKey / altKey は修飾、code は物理キー。省略した修飾は false、code は空
 * @returns ショートカット判定へ渡す最小のキーボードイベント
 */
function CreateKeyEvent(partial: { key: string; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; code?: string }): KeyboardEvent {
	// 判定に使うキーと修飾だけを埋めたイベント。未指定の修飾は押していない
	return {
		// 押した文字。大文字小文字は呼び出し側の期待に合わせる
		key: partial.key,
		// 物理キー。省略時は空文字で、文字キー以外を見ない
		code: partial.code ?? '',
		// Ctrl。省略時は押していない
		ctrlKey: partial.ctrlKey ?? false,
		// Shift。省略時は押していない
		shiftKey: partial.shiftKey ?? false,
		// Alt。省略時は押していない
		altKey: partial.altKey ?? false
	} as KeyboardEvent;
}

describe('keybindings', () => {
	it('Ctrl+E は表示モード切替ショートカットと一致する', () => {
		expect(MatchesShortcut(CreateKeyEvent({ key: 'e', ctrlKey: true }), 'Ctrl+E')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: 'E', ctrlKey: true }), 'Ctrl+E')).toBe(true);
	});

	it('修飾キー不足・余分は不一致', () => {
		expect(MatchesShortcut(CreateKeyEvent({ key: 'e' }), 'Ctrl+E')).toBe(false);
		expect(MatchesShortcut(CreateKeyEvent({ key: 'e', ctrlKey: true, shiftKey: true }), 'Ctrl+E')).toBe(false);
	});

	it('設定値の別ショートカットも判定できる', () => {
		expect(MatchesShortcut(CreateKeyEvent({ key: 'm', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+M')).toBe(true);
	});

	it('Ctrl+R を置換ショートカットとして判定できる', () => {
		expect(MatchesShortcut(CreateKeyEvent({ key: 'r', ctrlKey: true }), 'Ctrl+R')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: 'R', ctrlKey: true }), 'Ctrl+R')).toBe(true);
	});

	it('F3 と Shift+F3 を別の検索操作として判定できる', () => {
		expect(MatchesShortcut(CreateKeyEvent({ key: 'F3' }), 'F3')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: 'F3', shiftKey: true }), 'Shift+F3')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: 'F3', shiftKey: true }), 'F3')).toBe(false);
	});

	it('分割ビューの既定ショートカットを判定できる', () => {
		expect(MatchesShortcut(CreateKeyEvent({ key: '_', code: 'Minus', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+-')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: '=', code: 'Minus', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+-')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: '|', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+\\')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+U')).toBe(true);
	});

	it('キー入力を設定保存形式へ変換できる', () => {
		expect(
			ShortcutFromKeyboardEvent(
				CreateKeyEvent({
					key: 'U',
					code: 'KeyU',
					ctrlKey: true,
					shiftKey: true
				})
			)
		).toBe('Ctrl+Shift+U');
		expect(
			ShortcutFromKeyboardEvent(
				CreateKeyEvent({
					key: '_',
					code: 'Minus',
					ctrlKey: true,
					shiftKey: true
				})
			)
		).toBe('Ctrl+Shift+-');
		expect(
			ShortcutFromKeyboardEvent(
				CreateKeyEvent({
					key: '+',
					code: 'Equal',
					ctrlKey: true,
					shiftKey: true
				})
			)
		).toBe('Ctrl+Shift+=');
		expect(ShortcutFromKeyboardEvent(CreateKeyEvent({ key: 'F3' }))).toBe('F3');
		expect(ShortcutFromKeyboardEvent(CreateKeyEvent({ key: 'a', code: 'KeyA' }))).toBeNull();
	});

	it('Equal と Space の物理キーを判定できる', () => {
		expect(MatchesShortcut(CreateKeyEvent({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+=')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: ' ', code: 'Space', ctrlKey: true }), 'Ctrl+Space')).toBe(true);
	});

	it('JIS 配列の Ctrl+; と Ctrl+: を日付と時刻の挿入として判定できる', () => {
		// JIS 配列の ; と : は別の物理キーで、どちらも Shift を押さずに打てる
		expect(MatchesShortcut(CreateKeyEvent({ key: ';', code: 'Semicolon', ctrlKey: true }), 'Ctrl+;')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: ':', code: 'Quote', ctrlKey: true }), 'Ctrl+:')).toBe(true);
		expect(MatchesShortcut(CreateKeyEvent({ key: ';', code: 'Semicolon', ctrlKey: true }), 'Ctrl+:')).toBe(false);
		// US 配列の : は Shift+; なので、Shift の要らない Ctrl+: とは一致しない
		expect(MatchesShortcut(CreateKeyEvent({ key: ':', code: 'Semicolon', ctrlKey: true, shiftKey: true }), 'Ctrl+:')).toBe(false);
	});

	it('Ctrl+; と Ctrl+: のキー入力を設定保存形式へ変換できる', () => {
		expect(ShortcutFromKeyboardEvent(CreateKeyEvent({ key: ';', code: 'Semicolon', ctrlKey: true }))).toBe('Ctrl+;');
		expect(ShortcutFromKeyboardEvent(CreateKeyEvent({ key: ':', code: 'Quote', ctrlKey: true }))).toBe('Ctrl+:');
	});

	it('表記順にかかわらずショートカット競合を検出する', () => {
		expect(NormalizeShortcut('Shift+Ctrl+U')).toBe(NormalizeShortcut('Ctrl+Shift+U'));
		expect(
			FindShortcutConflicts(
				{
					unsplit: 'Ctrl+Shift+U',
					find: 'Ctrl+F'
				},
				'find',
				'Shift+Ctrl+U'
			)
		).toEqual(['unsplit']);
	});

	it('Windows予約キー Ctrl+Shift+0 を警告対象にする', () => {
		expect(IsKnownWindowsReservedShortcut('Shift+Ctrl+0')).toBe(true);
		expect(IsKnownWindowsReservedShortcut('Ctrl+Shift+U')).toBe(false);
	});
});
