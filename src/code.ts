/** 两个人的暗号：网页和 functions/api/photos 用同一套算法。空格、大小写、全角半角不同都算一样，免得手机输入法自动改了就对不上 */
export const tidy = (code: string) => code.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** 暗号够不够难猜：一个汉字顶两个字母，至少 8 个；不能全是数字，生日和纪念日几万次就能试出来 */
export const strongEnough = (code: string) => !/^\d*$/.test(tidy(code)) && [...tidy(code)].reduce((n, c) => n + (c >= '\u2e80' ? 2 : 1), 0) >= 8;

/** 暗号本身不存也不传，只用它算出来的这一串 */
export async function tokenOf(code: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`xmas-album:${tidy(code)}`));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
