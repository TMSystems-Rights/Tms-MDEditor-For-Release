/**
 * 混在する行末を保ったまま、編集後の本文へマップを合わせることを確認する
 * @file
 */
import { describe, expect, it } from 'vitest';
import { AreLineEolsEqual, CreateUniformLineEols, ReconstructWithLineEols, SplitPreservingEol, SyncLineEols, ToCm6Text } from './lineEol';

describe('lineEol utils', () => {
	it('行末マップの内容を比較する', () => {
		expect(AreLineEolsEqual(['crlf', null], ['crlf', null])).toBe(true);
		expect(AreLineEolsEqual(['crlf', null], ['lf', null])).toBe(false);
		expect(AreLineEolsEqual(['crlf'], ['crlf', null])).toBe(false);
	});

	it('roundtrips mixed eol with そのまま保存 semantics', () => {
		// LF と CRLF が混ざる本文。往復でこの文字列へ戻る
		const ORIGINAL = '# test\n\nあああ\nいいい\nううう\n\n\nああああ\r\n\r\na\r\n';
		// 行本文と行末種別を分けた結果。行末は配列で残す
		const SPLIT    = SplitPreservingEol(ORIGINAL);
		// CodeMirror へ渡す LF 統一の本文
		const CM6_TEXT = ToCm6Text(SPLIT.lines, SPLIT.eols);
		// 行末マップを戻して組み立てた本文。original と一致する
		const RESTORED = ReconstructWithLineEols(CM6_TEXT, SPLIT.eols, 'lf');

		expect(RESTORED).toBe(ORIGINAL);
		expect(SPLIT.eols).toEqual(['lf', 'lf', 'lf', 'lf', 'lf', 'lf', 'lf', 'crlf', 'crlf', 'crlf']);
	});

	it('keeps line eols by index when only text changes', () => {
		// 行末が CRLF、LF、CRLF の 3 行。本文だけを変える
		const ORIGINAL   = 'a\r\nb\nc\r\n';
		// 編集前の行末マップ
		const SPLIT      = SplitPreservingEol(ORIGINAL);
		// 編集前の LF 本文。行の対応を取る基準
		const CM6_BEFORE = ToCm6Text(SPLIT.lines, SPLIT.eols);
		// 1 行目の文字だけを変えた LF 本文。行数は同じ
		const CM6_AFTER  = 'A\nb\nc\n';
		// 行数が変わらないので、元の行末種別を行番号で残す
		const SYNCED     = SyncLineEols(SPLIT.eols, CM6_BEFORE, CM6_AFTER, 'lf');
		// 残した行末で組み立てた本文。1 行目だけ大文字
		const RESTORED   = ReconstructWithLineEols(CM6_AFTER, SYNCED, 'lf');

		expect(RESTORED).toBe('A\r\nb\nc\r\n');
	});

	it('改行が変わらない本文編集では既存の行末マップを再利用する', () => {
		// 再利用できる行末マップ。2 行目は改行を持たない
		const PREVIOUS_EOLS = ['crlf', null] as const;
		// 1 行目の先頭へ文字を足しただけ。行末の並びは変わらない
		const SYNCED        = SyncLineEols([...PREVIOUS_EOLS], 'a\nb', 'ka\nb', 'lf');

		expect(SYNCED).toEqual(PREVIOUS_EOLS);
		expect(SyncLineEols(SYNCED, 'ka\nb', 'か\nb', 'lf')).toBe(SYNCED);
	});

	it('uses fallback eol for newly inserted lines', () => {
		// 2 行とも CRLF。間に 1 行足す
		const ORIGINAL   = 'a\r\nc\r\n';
		// 編集前の行末マップ。2 件とも crlf
		const SPLIT      = SplitPreservingEol(ORIGINAL);
		// 編集前の LF 本文
		const CM6_BEFORE = ToCm6Text(SPLIT.lines, SPLIT.eols);
		// 中間に b の行を足した LF 本文。新しい行の行末はフォールバック
		const CM6_AFTER  = 'a\nb\nc\n';
		// 既存行は crlf のまま、挿入行だけ lf
		const SYNCED     = SyncLineEols(SPLIT.eols, CM6_BEFORE, CM6_AFTER, 'lf');
		// 挿入行だけ LF、既存行は CRLF の本文
		const RESTORED   = ReconstructWithLineEols(CM6_AFTER, SYNCED, 'lf');

		expect(RESTORED).toBe('a\r\nb\nc\r\n');
	});

	it('creates uniform eol map for unify save', () => {
		// 統一保存の対象。行末はまだ LF
		const CM6_TEXT = 'a\nb\n';
		// 全行を CRLF にした行末マップ。行数は本文の行数
		const EOLS     = CreateUniformLineEols(CM6_TEXT, 'crlf');
		expect(ReconstructWithLineEols(CM6_TEXT, EOLS, 'crlf')).toBe('a\r\nb\r\n');
	});
});
