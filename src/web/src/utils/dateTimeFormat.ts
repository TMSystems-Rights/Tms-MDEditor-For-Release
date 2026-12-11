/**
 * 日付と時刻を、Java の DateTimeFormatter に倣った書式文字列で文字列にする
 * 現在時刻の取得とエディタへの挿入は持たず、渡された日時を書式どおりに並べるだけ
 * @file
 */

/**
 * 書式の 1 文字が表す値の種類
 * 時の 4 種は範囲が違う。`hour23` は 0〜23、`hour24` は 1〜24、`hour11` は 0〜11、`hour12` は 1〜12
 */
type DateTimeField = 'year' | 'month' | 'day' | 'weekday' | 'amPm' | 'hour23' | 'hour24' | 'hour11' | 'hour12' | 'minute' | 'second' | 'fraction';

/**
 * 曜日の短い表記。`Date.getDay()` の 0（日曜）から並べる
 * Java の日本語ロケールの `E` と同じ 1 文字
 */
const WEEKDAY_SHORT_NAMES = ['日', '月', '火', '水', '木', '金', '土'] as const;

/**
 * 書式の 1 文字を、どの値として読むかの対応
 * キーは書式の文字、値は値の種類。ここに無い英字は文字としてそのまま出す
 */
const PATTERN_FIELDS: Readonly<Record<string, DateTimeField>> = {
	// 年。Java の y
	y: 'year',
	// 年。Java では週基準の年だが、`YYYY-MM-DD` の書き方を受けるため y と同じに読む
	Y: 'year',
	// 月。Java の M。分の m とは大文字小文字で分ける
	M: 'month',
	// 日。Java の d。Java で使えない 3 文字以上は、Excel などと同じく曜日として読む
	d: 'day',
	// 日。Java では年内の通算日だが、`YYYY-MM-DD` の書き方を受けるため d と同じに読む
	D: 'day',
	// 曜日。Java の E
	E: 'weekday',
	// 午前と午後。Java の a
	a: 'amPm',
	// 時。0〜23。Java の H
	H: 'hour23',
	// 時。1〜24。Java の k
	k: 'hour24',
	// 時。0〜11。Java の K
	K: 'hour11',
	// 時。1〜12。Java の h
	h: 'hour12',
	// 分。Java の m
	m: 'minute',
	// 秒。Java の s
	s: 'second',
	// 秒の小数部。Java の S
	S: 'fraction'
};

/**
 * 日時を書式どおりの文字列にする
 * 同じ英字の連続を 1 つの記号として読み、桁数で 0 埋めや表記を変える。`'` で囲んだ部分と、記号に無い文字はそのまま出す
 * @param date - 文字列にする日時。ローカル時刻で読む
 * @param pattern - `yyyy-MM-dd` や `HH:mm` のような書式。`''` は `'` 1 文字になる。空文字なら空文字を返す
 * @returns 書式を当てはめた文字列。閉じていない `'` は、文字列の終わりまでを文字として出す
 */
export function FormatDateTime(date: Date, pattern: string): string {
	// 組み立て途中の結果
	let result = '';
	// いま読んでいる書式の位置。0 始まり
	let index  = 0;

	while (index < pattern.length) {
		// いまの位置の 1 文字
		const CHAR = pattern[index];

		// ----- 文字として出す部分 -----
		// `'` から始まる部分。`''` は `'` 1 文字、それ以外は次の `'` までを文字として出す
		if (CHAR === "'") {
			// 次の文字も `'` のときは、囲みではなく `'` 1 文字として出す
			if (pattern[index + 1] === "'") {
				result += "'";
				index  += 2;
				continue;
			}

			// 囲みの中身の先頭位置
			let cursor = index + 1;
			while (cursor < pattern.length) {
				// 囲みの中の `''` は `'` 1 文字として出し、囲みは続ける
				if (pattern[cursor] === "'" && pattern[cursor + 1] === "'") {
					result += "'";
					cursor += 2;
					continue;
				}
				// 対になる `'` で囲みを閉じる
				if (pattern[cursor] === "'") {
					break;
				}
				result += pattern[cursor];
				cursor += 1;
			}
			// 閉じた `'` の次へ進む。閉じていないときは終わりを越えてループを抜ける
			index = cursor + 1;
			continue;
		}

		// 記号に当たる文字か。記号でなければ、英字でもそのまま出す
		const FIELD = PATTERN_FIELDS[CHAR];
		// 記号に無い文字。区切り、日本語、未定義の英字はそのまま出す
		if (!FIELD) {
			result += CHAR;
			index  += 1;
			continue;
		}

		// ----- 記号を値に置き換える -----
		// 同じ文字の連続の終わり。連続の長さが桁数や表記を決める
		let end = index + 1;
		while (end < pattern.length && pattern[end] === CHAR) {
			end += 1;
		}
		result += FormatField(date, FIELD, end - index);
		index   = end;
	}

	return result;
}

/**
 * 1 つの記号を、桁数に応じた文字列にする
 * 数値は桁数まで 0 で埋める。桁数より長い値は切らない（年の 2 桁と小数部を除く）
 * @param date - 値を取り出す日時。ローカル時刻で読む
 * @param field - 取り出す値の種類
 * @param count - 書式で同じ文字が続いた数。1 以上
 * @returns 置き換えた文字列
 */
function FormatField(date: Date, field: DateTimeField, count: number): string {
	// 0〜23 の時。12 時間制の値はここから作る
	const HOURS = date.getHours();

	switch (field) {
		// 年。2 桁だけは下 2 桁に切り、ほかは桁数まで 0 で埋める
		case 'year': {
			// 西暦の年
			const YEAR = date.getFullYear();
			return count === 2 ? PadNumber(YEAR % 100, 2) : PadNumber(YEAR, count);
		}
		// 月。3 文字以上は `1月` のような日本語の表記にする
		case 'month': {
			// 1〜12 の月
			const MONTH = date.getMonth() + 1;
			return count >= 3 ? `${MONTH}月` : PadNumber(MONTH, count);
		}
		// 日。2 文字までは日の数字。`ddd` は `月`、`dddd` 以上は `月曜日` のように曜日を出す
		case 'day':
			return count >= 3 ? FormatWeekday(date, count >= 4) : PadNumber(date.getDate(), count);
		// 曜日。4 文字以上は `月曜日`、それより短いときは `月`
		case 'weekday':
			return FormatWeekday(date, count >= 4);
		// 午前と午後。桁数は見ない
		case 'amPm':
			return HOURS < 12 ? '午前' : '午後';
		// 0〜23 の時
		case 'hour23':
			return PadNumber(HOURS, count);
		// 1〜24 の時。0 時を 24 にする
		case 'hour24':
			return PadNumber(HOURS === 0 ? 24 : HOURS, count);
		// 0〜11 の時
		case 'hour11':
			return PadNumber(HOURS % 12, count);
		// 1〜12 の時。0 時と 12 時を 12 にする
		case 'hour12':
			return PadNumber(HOURS % 12 === 0 ? 12 : HOURS % 12, count);
		// 分
		case 'minute':
			return PadNumber(date.getMinutes(), count);
		// 秒
		case 'second':
			return PadNumber(date.getSeconds(), count);
		// 秒の小数部。ミリ秒 3 桁の先頭から桁数ぶん取り、4 桁目以降は 0 で埋める
		case 'fraction':
			return PadNumber(date.getMilliseconds(), 3).padEnd(count, '0').slice(0, count);
	}
}

/**
 * 曜日を日本語で出す
 * @param date - 曜日を取り出す日時。ローカル時刻で読む
 * @param longName - true なら `月曜日`、false なら `月`
 * @returns 曜日の表記
 */
function FormatWeekday(date: Date, longName: boolean): string {
	// 曜日の 1 文字の表記
	const SHORT_NAME = WEEKDAY_SHORT_NAMES[date.getDay()];
	return longName ? `${SHORT_NAME}曜日` : SHORT_NAME;
}

/**
 * 0 以上の整数を、桁数まで先頭を 0 で埋めた文字列にする
 * @param value - 文字列にする整数。0 以上
 * @param width - 最小の桁数。値の桁数の方が多いときは埋めない
 * @returns 0 で埋めた数字の文字列
 */
function PadNumber(value: number, width: number): string {
	return String(value).padStart(width, '0');
}
