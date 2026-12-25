import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean, orientation } from '../scripts/photos.mjs';

/** 拼一个只有段结构的 JPEG：Exif（带朝向和一段“地点”）、XMP、色彩描述、注释、量化表、图像数据 */
const seg = (marker: number, body: Buffer) => {
  const h = Buffer.from([0xff, marker, 0, 0]);
  h.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([h, body]);
};
const exif = (turn: number) => {
  const t = Buffer.alloc(26);
  t.write('II', 0, 'latin1');
  t.writeUInt16LE(42, 2);
  t.writeUInt32LE(8, 4);
  t.writeUInt16LE(1, 8);
  t.writeUInt16LE(0x0112, 10);
  t.writeUInt16LE(3, 12);
  t.writeUInt32LE(1, 14);
  t.writeUInt16LE(turn, 18);
  return seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t, Buffer.from('GPS-SECRET')]));
};
const image = Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
const jpg = (turn: number) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]), exif(turn), seg(0xe1, Buffer.from('http://ns.adobe.com/xap SECRET')), seg(0xe2, Buffer.from('ICC_PROFILE\0color')),
    seg(0xe2, Buffer.from('MPF\0SECRET')), seg(0xfe, Buffer.from('SECRET')), seg(0xdb, Buffer.from('table')), image,
  ]);

test('照片去掉地点等信息，朝向、色彩和图像数据还在', () => {
  for (const turn of [1, 3, 6, 8]) {
    const out = clean(jpg(turn));
    assert.ok(!out.includes('SECRET'));
    assert.equal(orientation(out), turn);
    assert.ok(out.includes('ICC_PROFILE') && out.includes('table'));
    assert.ok(out.subarray(-image.length).equals(image));
  }
  assert.throws(() => clean(Buffer.from('not a jpeg')));
});
