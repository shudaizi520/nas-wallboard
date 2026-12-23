import {test} from 'node:test';
import assert from 'node:assert/strict';
import {glassPalette, transmission} from './glass.js';

test('wallpaper polarity uses local brightness with a stable transition band', () => {
  const grid = color => Array(180).fill(color);
  assert.equal(glassPalette(grid(0xffffff)).mode, 'light');
  assert.equal(glassPalette(grid(0x101010)).mode, 'dark');
  assert.equal(glassPalette(grid(0x929292), 'dark').mode, 'dark');
  assert.equal(glassPalette(grid(0x929292), 'light').mode, 'light');
  for (const invalid of [null, [], grid(-1), grid(0x1000000), grid('123')]) assert.equal(glassPalette(invalid), null);
});

test('sharp rim detail is optional, bounded and independent of foreground polarity', () => {
  const colors = Array(180).fill(0xffffff);
  const detail = Array(2880).fill(0x112233);
  const fine = glassPalette(colors, null, detail);
  assert.equal(fine.mode, 'light');
  assert.equal(fine.columns, 40);
  assert.equal(fine.rows, 72);
  assert.equal(fine.colors, detail);
  for (const bad of [null, [], Array(2880), detail.slice(1), [...detail.slice(1), -1]]) {
    assert.deepEqual(glassPalette(colors, null, bad), glassPalette(colors));
  }
});

test('continuous local transmission limits bright patches behind light text and vice versa', () => {
  for (const light of [true, false]) {
    const levels = new Set();
    for (let y = 0; y <= 255; y++) {
      const t = transmission(y, light);
      assert.ok(t > 0 && t <= .841);
      const result = y*t + (light ? 249 : 17)*(1-t);
      assert.ok(light ? result >= 185 : result <= 77);
      levels.add(Math.round(100*t));
    }
    assert.ok(levels.size > 40);
    assert.ok(transmission(light ? 255 : 0, light) > .8);
  }
});

test('glass responds to texture independently of the average colour', () => {
  const average = Array(180).fill(0x737373);
  const smooth = glassPalette(average, null, Array(2880).fill(0x737373));
  const busy = glassPalette(average, null, Array.from({length:2880}, (_, i) => i % 2 ? 0xe6e6e6 : 0));
  assert.equal(smooth.mode,busy.mode);
  assert.equal(smooth.complexity,0);
  assert.equal(busy.complexity,1);
});

test('high resolution glass is optional and keeps legacy wallpaper messages working', () => {
  const colors = Array(180).fill(0x111111);
  const detail = Array(2880).fill(0x222222);
  const fineDetail = Array(46080).fill(0x333333);
  const high = glassPalette(colors, null, detail, fineDetail);
  assert.equal(high.columns, 160);
  assert.equal(high.rows, 288);
  assert.equal(high.mode, 'dark');
  assert.equal(high.colors, fineDetail);
  assert.deepEqual(glassPalette(colors, null, detail, fineDetail.slice(1)), glassPalette(colors, null, detail));
  for (const light of [true, false]) {
    for (let y = 0; y <= 255; y++) {
      const pass = transmission(y, light, true);
      const result = y * pass + (light ? 249 : 17) * (1 - pass);
      assert.ok(pass > 0 && pass <= .991);
      assert.ok(light ? result >= 171 : result <= 99);
    }
  }
});
