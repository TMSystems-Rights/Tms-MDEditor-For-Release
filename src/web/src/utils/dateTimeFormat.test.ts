/**
 * 日付と時刻の書式の、記号、桁数、文字として出す部分を検証する
 * @file
 */

import { describe, expect, it } from 'vitest';
import { FormatDateTime } from './dateTimeFormat';

/**
 * 午後の時刻を見るための固定の日時
 * 2026 年 3 月 5 日（木）15 時 07 分 09 秒 045 ミリ秒。ローカル時刻
 */
const AFTERNOON = new Date(2026, 2, 5, 15, 7, 9, 45);

/**
 * 0 時を見るための固定の日時
 * 2026 年 12 月 31 日（木）0 時 05 分 00 秒。ローカル時刻
 */
const MIDNIGHT = new Date(2026, 11, 31, 0, 5, 0, 0);

describe('FormatDateTime', () => {
	it('既定の日付の書式 YYYY-MM-DD は、年月日を 0 埋めで出す', () => {
		expect(FormatDateTime(AFTERNOON, 'YYYY-MM-DD')).toBe('2026-03-05');
	});

	it('既定の書式 YYYY年MM月DD日（EEEE） と HH時mm分 を日本語の表記で出す', () => {
		expect(FormatDateTime(new Date(2026, 11, 11), 'YYYY年MM月DD日（EEEE）')).toBe('2026年12月11日（金曜日）');
		expect(FormatDateTime(AFTERNOON, 'HH時mm分')).toBe('15時07分');
	});

	it('Java の書き方 yyyy/MM/dd と y/M/d も受ける', () => {
		expect(FormatDateTime(AFTERNOON, 'yyyy/MM/dd')).toBe('2026/03/05');
		expect(FormatDateTime(AFTERNOON, 'y/M/d')).toBe('2026/3/5');
	});

	it('年の 2 桁は下 2 桁を出す', () => {
		expect(FormatDateTime(AFTERNOON, 'yy.MM.dd')).toBe('26.03.05');
	});

	it('既定の時刻の書式 HH:mm は 24 時間制で出す', () => {
		expect(FormatDateTime(AFTERNOON, 'HH:mm')).toBe('15:07');
		expect(FormatDateTime(MIDNIGHT, 'HH:mm')).toBe('00:05');
	});

	it('hh と h は 12 時間制で、0 時は 12 になる', () => {
		expect(FormatDateTime(AFTERNOON, 'hh:mm')).toBe('03:07');
		expect(FormatDateTime(MIDNIGHT, 'h:mm')).toBe('12:05');
	});

	it('k は 1〜24、K は 0〜11 の時を出す', () => {
		expect(FormatDateTime(MIDNIGHT, 'k')).toBe('24');
		expect(FormatDateTime(AFTERNOON, 'K')).toBe('3');
	});

	it('a は午前と午後を出す', () => {
		expect(FormatDateTime(AFTERNOON, 'a h:mm')).toBe('午後 3:07');
		expect(FormatDateTime(MIDNIGHT, 'ah時')).toBe('午前12時');
	});

	it('秒と秒の小数部を桁数どおりに出す', () => {
		expect(FormatDateTime(AFTERNOON, 'HH:mm:ss.SSS')).toBe('15:07:09.045');
		expect(FormatDateTime(AFTERNOON, 's.S')).toBe('9.0');
		expect(FormatDateTime(AFTERNOON, 'SSSSS')).toBe('04500');
	});

	it('E は曜日の 1 文字、EEEE は曜日の名前を出す', () => {
		expect(FormatDateTime(AFTERNOON, 'yyyy-MM-dd(E)')).toBe('2026-03-05(木)');
		expect(FormatDateTime(AFTERNOON, 'EEEE')).toBe('木曜日');
	});

	it('ddd と DDD は曜日の 1 文字、dddd と DDDD は曜日の名前を出す', () => {
		expect(FormatDateTime(new Date(2026, 11, 11), 'YYYY-MM-DD（ddd）')).toBe('2026-12-11（金）');
		expect(FormatDateTime(AFTERNOON, 'yyyy/MM/dd (DDD)')).toBe('2026/03/05 (木)');
		expect(FormatDateTime(AFTERNOON, 'dddd')).toBe('木曜日');
		expect(FormatDateTime(AFTERNOON, 'DDDD')).toBe('木曜日');
	});

	it('MMM 以上は 1月 のような月の表記にする', () => {
		expect(FormatDateTime(MIDNIGHT, 'MMM')).toBe('12月');
	});

	it('日本語の区切りは囲まずにそのまま出す', () => {
		expect(FormatDateTime(AFTERNOON, 'yyyy年M月d日')).toBe('2026年3月5日');
		expect(FormatDateTime(AFTERNOON, 'H時mm分')).toBe('15時07分');
	});

	it("' で囲んだ英字は記号として読まない", () => {
		expect(FormatDateTime(AFTERNOON, "yyyy-MM-dd'T'HH:mm")).toBe('2026-03-05T15:07');
		expect(FormatDateTime(AFTERNOON, "'Date: 'yyyy")).toBe('Date: 2026');
	});

	it("'' は ' 1 文字になり、囲みの中でも同じ", () => {
		expect(FormatDateTime(AFTERNOON, "HH''mm")).toBe("15'07");
		expect(FormatDateTime(AFTERNOON, "'it''s' H")).toBe("it's 15");
	});

	it("閉じていない ' は終わりまでを文字として出す", () => {
		expect(FormatDateTime(AFTERNOON, "HH 'abc")).toBe('15 abc');
	});

	it('記号に無い英字はそのまま出す', () => {
		expect(FormatDateTime(AFTERNOON, 'HH:mm z')).toBe('15:07 z');
	});

	it('空の書式は空文字を返す', () => {
		expect(FormatDateTime(AFTERNOON, '')).toBe('');
	});
});
