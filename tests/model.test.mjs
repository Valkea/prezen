import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, CORE, plain } from './load.mjs';

const PZ = load([...CORE, 'src/js/player.js', 'src/js/editor/sample.js']);

test('the welcome deck is valid and survives normalisation unchanged', () => {
  const d = PZ.sampleDoc();
  assert.ok(d.slides.length >= 4);
  assert.deepEqual(plain(PZ.normalizeDoc(plain(d))), plain(d));
});

test('share links round-trip the whole presentation', async () => {
  const d = PZ.sampleDoc();
  const packed = await PZ.encodeDoc(d);
  assert.match(packed, /^z[A-Za-z0-9_-]+$/);
  const back = await PZ.decodeDoc(packed);
  assert.deepEqual(plain(back), plain(PZ.normalizeDoc(plain(d))));
  assert.ok(packed.length < JSON.stringify(d).length / 3, 'compressed');
});

test('password-protected links are encrypted and need the password', async () => {
  const d = PZ.sampleDoc();
  d.password = 'correct horse';
  const packed = await PZ.encodeDoc(d);
  assert.ok(PZ.isLocked(packed));
  assert.match(packed, /^e[A-Za-z0-9_-]+$/);
  await assert.rejects(PZ.unpackJson(packed), /Unknown link format/);
  await assert.rejects(PZ.decodeDoc(packed, { password: 'wrong' }), (e) => e.wrongPassword === true);
  const back = await PZ.decodeDoc(packed, { password: 'correct horse' });
  assert.equal(back.password, 'correct horse');
  assert.deepEqual(plain(back), plain(PZ.normalizeDoc(plain(d))));
  assert.notEqual(await PZ.encodeDoc(d), packed, 'fresh salt and iv each time');
});

test('documents without a password stay open', async () => {
  const d = PZ.newDoc();
  assert.equal(PZ.normalizeDoc(plain(d)).password, undefined);
  assert.equal(PZ.normalizeDoc(Object.assign(plain(d), { password: 42 })).password, undefined);
  assert.equal(PZ.isLocked(await PZ.encodeDoc(d)), false);
});

test('false values survive links (inTop:false, autoH:false)', async () => {
  const d = PZ.newDoc();
  d.slides[0].els[0].autoH = false;
  d.effects.x1 = { id: 'x1', name: 'Mine', kind: 'transition', inTop: false, in: [{ opacity: 0 }, {}], out: [] };
  const back = await PZ.decodeDoc(await PZ.encodeDoc(d));
  assert.equal(back.slides[0].els[0].autoH, false);
  assert.equal(back.effects.x1.inTop, false);
});

test('untrusted documents are cleaned', () => {
  const d = PZ.normalizeDoc({
    v: 1, title: 42, w: 1e9, h: -5,
    slides: [{ els: [
      { type: 'script', x: 1 },
      { type: 'text', html: '<b>hi</b>', link: 'javascript:alert(1)', x: 'oops', opacity: 9, style: { color: 'red;background:url(x)', font: '"><script>' } },
      { type: 'image', src: 'images/a.png', fit: 'weird', filters: { brightness: 9999 } },
    ] }, null],
    assets: { good: 'data:image/png;base64,iVBORw0KGgo=', bad: 'data:text/html;base64,PHNjcmlwdD4=', 'bad id!': 'data:image/png;base64,AA==' },
    effects: { e1: { id: 'e1', kind: 'in', frames: [{ opacity: 0, clip: 'url(javascript:x)' }, { x: 'a' }] }, e2: { id: '../x', kind: 'in' } },
  });
  assert.equal(d.title, 'Untitled presentation');
  assert.equal(d.w, 8000); assert.equal(d.h, 100);
  assert.equal(d.slides.length, 1);
  const [t, img] = d.slides[0].els;
  assert.equal(d.slides[0].els.length, 2);
  assert.equal(t.link, '');
  assert.equal(t.x, 0);
  assert.equal(t.opacity, 1);
  assert.equal(t.style.color, '#1d2433');
  assert.equal(t.style.font, 'Inter');
  assert.equal(img.fit, 'cover');
  assert.equal(img.filters.brightness, 300);
  assert.deepEqual(Object.keys(d.assets), ['good']);
  assert.deepEqual(Object.keys(d.effects), ['e1']);
  assert.deepEqual(plain(d.effects.e1.frames), [{ opacity: 0 }, {}]);
});

test('new documents: size presets and custom sizes', () => {
  assert.deepEqual([PZ.newDoc().w, PZ.newDoc().h], [1920, 1080]);
  const p = PZ.newDoc({ aspect: '4:3' });
  assert.deepEqual([p.w, p.h], [1440, 1080]);
  const c = PZ.newDoc({ w: 1200.4, h: 628 });
  assert.deepEqual([c.w, c.h], [1200, 628]);
  const big = PZ.newDoc({ w: 99999, h: 5 });
  assert.deepEqual([big.w, big.h], [8000, 100]);
  const bad = PZ.newDoc({ aspect: '4:3', w: NaN, h: -1 });
  assert.deepEqual([bad.w, bad.h], [1440, 1080]);
  assert.deepEqual(plain(PZ.normalizeDoc(plain(c))).w, 1200);
});

test('text styles: new slides use them, links and files keep them', async () => {
  const d = PZ.newDoc();
  assert.deepEqual(plain(Object.keys(d.textStyles)), plain(PZ.TEXT_STYLES.map((s) => s.id)));
  const [title, sub] = d.slides[0].els;
  assert.equal(title.ts, 'title');
  assert.equal(sub.ts, 'subtitle');
  assert.equal(title.style.size, d.textStyles.title.size);
  assert.equal(title.style.align, 'center', 'alignment stays per text');
  assert.equal(PZ.textStyleModified(d, title), false);
  const content = PZ.newSlide(d, 'title-content').els;
  assert.deepEqual(plain(content.map((e) => e.ts)), ['h1', 'body']);
  d.textStyles.h1.color = '#ff0000';
  const back = await PZ.decodeDoc(await PZ.encodeDoc(d));
  assert.equal(back.textStyles.h1.color, '#ff0000');
  assert.equal(back.slides[0].els[0].ts, 'title');
});

test('text styles: changing one updates its texts everywhere, and only them', () => {
  const d = PZ.newDoc();
  d.slides.push(PZ.newSlide(d, 'title-content'), PZ.newSlide(d, 'two-col'));
  const h1s = [d.slides[1].els[0], d.slides[2].els[0]];
  const loose = PZ.make.text(d, { html: 'free', style: { size: d.textStyles.h1.size } }); // same size, not linked
  d.slides[2].els.push(loose);
  PZ.setTextStyle(d, 'h1', { size: 90, color: '#123456', font: 'Poppins' });
  assert.equal(d.textStyles.h1.size, 90);
  assert.equal(d.textStyles.h1.bold, true, 'values not given are kept');
  assert.deepEqual(plain(h1s.map((e) => [e.style.size, e.style.font, e.style.color])), [[90, 'Poppins', '#123456'], [90, 'Poppins', '#123456']]);
  assert.equal(h1s[0].style.align, 'left', 'alignment is not part of a style');
  assert.equal(loose.style.size, 70, 'texts without the style are untouched');
  assert.equal(d.slides[0].els[0].style.size, d.textStyles.title.size, 'other styles are untouched');
  assert.deepEqual(plain(PZ.textStyleUses(d)), { title: 1, subtitle: 1, h1: 2, body: 3 });
  PZ.useTextStyle(d, loose, 'h1');
  assert.equal(loose.style.font, 'Poppins');
  PZ.useTextStyle(d, loose, '');
  assert.equal(loose.ts, undefined);
  assert.equal(loose.style.font, 'Poppins', 'leaving a style keeps the look');
});

test('text styles: texts that do not match their style are unlinked on load', () => {
  const d = PZ.newDoc();
  d.slides[0].els[0].style.color = '#00aa00';
  assert.equal(PZ.textStyleModified(d, d.slides[0].els[0]), true);
  const back = PZ.normalizeDoc(plain(d));
  assert.equal(back.slides[0].els[0].ts, undefined);
  assert.equal(back.slides[0].els[0].style.color, '#00aa00');
  assert.equal(back.slides[0].els[1].ts, 'subtitle');
});

test('text styles: theme changes reach the styles that used the theme', () => {
  const d = PZ.newDoc();
  const old = PZ.clone(d.theme);
  d.textStyles.h2.font = 'Lora';
  d.theme.font = 'Poppins';
  d.theme.color = '#222222';
  PZ.followTheme(d, old);
  assert.equal(d.textStyles.title.font, 'Poppins');
  assert.equal(d.slides[0].els[0].style.font, 'Poppins');
  assert.equal(d.textStyles.h2.font, 'Lora');
  assert.equal(d.textStyles.quote.font, 'Playfair Display');
  assert.equal(d.textStyles.body.color, '#222222');
  assert.equal(d.textStyles.subtitle.color, '#5c6577', 'muted styles keep their colour');
});

test('text styles: untrusted and older files', () => {
  const old = PZ.normalizeDoc({ v: 1, h: 2160, slides: [{ els: [{ type: 'text', html: 'x', ts: 'h9' }, { type: 'shape', ts: 'h1' }] }] });
  assert.equal(old.textStyles.title.size, 216, 'defaults follow the page height');
  assert.equal(old.slides[0].els[0].ts, undefined);
  assert.equal(old.slides[0].els[1].ts, undefined, 'only text boxes are linked');
  const d = PZ.normalizeDoc({ v: 1, textStyles: { title: { size: 5000, color: 'red;x', font: '"><b>', bold: 'yes' }, h1: { italic: true }, evil: { size: 1 } }, slides: [] });
  assert.equal(d.textStyles.title.size, 1000);
  assert.equal(d.textStyles.title.color, '#1d2433');
  assert.equal(d.textStyles.title.font, 'Inter');
  assert.equal(d.textStyles.title.bold, true, 'invalid values fall back to the default');
  assert.equal(d.textStyles.h1.italic, true);
  assert.equal(d.textStyles.h1.bold, true, 'missing values keep the default');
  assert.equal(d.textStyles.evil, undefined);
});

test('style positions: set from a text, forgotten, kept by links, cleaned on load', async () => {
  const d = PZ.newDoc();
  d.slides.push(PZ.newSlide(d, 'title-content'));
  const [h1] = d.slides[1].els;
  assert.equal(PZ.stylePos(d, 'h1'), null);
  assert.equal(PZ.atStylePos(d, h1), false);
  PZ.setStylePos(d, 'h1', h1);
  assert.deepEqual(plain(d.tsPos), { h1: { x: h1.x, y: h1.y, w: h1.w } });
  assert.equal(PZ.atStylePos(d, h1), true);
  h1.y = Math.round(h1.y); // 86.4 from the layout, rounded by a drag
  assert.equal(PZ.atStylePos(d, h1), true, 'to the pixel');
  h1.y += 1;
  assert.equal(PZ.atStylePos(d, h1), false);
  PZ.setStylePos(d, 'h9', h1);
  assert.deepEqual(plain(Object.keys(d.tsPos)), ['h1'], 'unknown styles are ignored');
  const back = await PZ.decodeDoc(await PZ.encodeDoc(d));
  assert.deepEqual(plain(back.tsPos), plain(d.tsPos));
  PZ.setStylePos(d, 'h1', null);
  assert.equal(d.tsPos, undefined, 'no empty object left');
  const bad = PZ.normalizeDoc({ v: 1, slides: [], tsPos: { h1: { x: 'a', y: 1, w: 2 }, h2: { x: 1e9, y: -3.6, w: 0 }, evil: { x: 1, y: 1, w: 1 } } });
  assert.deepEqual(plain(bad.tsPos), { h2: { x: 3840, y: -3.6, w: 1 } });
  assert.equal(PZ.normalizeDoc({ v: 1, slides: [], tsPos: { evil: {} } }).tsPos, undefined);
});

test('paste properties: each group goes where it fits', () => {
  const d = PZ.newDoc();
  d.slides.push(PZ.newSlide(d, 'image-right'));
  const s = d.slides[1];
  const [h1, body, img] = s.els;
  const shape = PZ.make.shape(d, { x: 5, y: 6, w: 70, h: 80, fill: '#00ff00', radius: 9, shadow: 'soft' });
  s.els.push(shape);
  Object.assign(h1, { x: 11, y: 22, w: 333, h: 44, rot: 5, opacity: 0.5, anim: { effect: 'fade-in', trigger: 'click', duration: 600, delay: 0, easing: '', order: 7 } });
  const p = PZ.propsOf(h1);
  assert.equal(p.html, undefined, 'content is not copied');
  assert.equal(p.id, undefined);

  assert.equal(PZ.pasteProps(d, s, body, p, ['pos', 'size']), true);
  assert.deepEqual([body.x, body.y, body.w, body.h, body.autoH, body.rot], [11, 22, 333, 44, true, 0]);
  assert.equal(PZ.pasteProps(d, s, body, p, ['pos', 'size']), false, 'nothing left to change');

  PZ.pasteProps(d, s, body, p, ['text']);
  assert.equal(body.ts, 'h1', 'the text style link comes along');
  assert.equal(body.style.size, d.textStyles.h1.size);

  PZ.pasteProps(d, s, img, p, ['size', 'text', 'look']);
  assert.deepEqual([img.w, img.h, img.opacity, img.radius], [333, 44, 0.5, 24], 'images take size and opacity, not the text format or the text box');

  PZ.pasteProps(d, s, shape, p, ['text', 'look']);
  assert.equal(shape.style.size, d.textStyles.h1.size);
  assert.equal(shape.style.pad, 20, 'a shape keeps its own padding');
  assert.deepEqual([shape.fill, shape.radius, shape.shadow, shape.opacity], ['#00ff00', 9, '', 0.5], 'fill and corners only between shapes');

  const sp = PZ.propsOf(shape);
  const other = PZ.make.shape(d, { shape: 'ellipse', fill: '#000000' });
  s.els.push(other);
  PZ.pasteProps(d, s, other, sp, ['look']);
  assert.deepEqual([other.shape, other.fill, other.radius], ['ellipse', '#00ff00', 9]);

  PZ.pasteProps(d, s, img, p, ['anim']);
  assert.equal(img.anim.effect, 'fade-in');
  assert.equal(img.anim.order, 8, 'plays after the animations already there');
  img.anim.order = 3;
  PZ.pasteProps(d, s, img, p, ['anim']);
  assert.equal(img.anim.order, 3, 'an animated element keeps its turn');
  PZ.pasteProps(d, s, img, sp, ['anim']);
  assert.equal(img.anim, null, 'no animation copied: removed');

  const free = PZ.propsOf(Object.assign(PZ.clone(h1), { style: Object.assign({}, h1.style, { color: '#ff00ff' }) }));
  PZ.pasteProps(d, s, body, free, ['text']);
  assert.equal(body.ts, undefined, 'a custom format makes the text custom');
  assert.equal(body.style.color, '#ff00ff');

  body.locked = true;
  assert.equal(PZ.canPasteProps(p, body, 'pos'), false);
  assert.equal(PZ.pasteProps(d, s, body, Object.assign({}, p, { x: 999 }), ['pos', 'size', 'rot']), false, 'locked elements keep their place');
  assert.equal(PZ.canPasteProps(p, img, 'text'), false);
  assert.equal(PZ.canPasteProps(PZ.propsOf(img), body, 'text'), false);
});

test('image crop: clamped, at least 10 % kept, empty crop dropped', () => {
  assert.equal(PZ.normCrop(null), null);
  assert.equal(PZ.normCrop({ t: 0, r: 0, b: 0, l: 0 }), null);
  assert.deepEqual(plain(PZ.normCrop({ t: 10, r: 'x', b: 5.556, l: -3 })), { t: 10, r: 0, b: 5.56, l: 0 });
  assert.deepEqual(plain(PZ.normCrop({ t: 80, b: 80, l: 200, r: 50 })), { t: 80, r: 0, b: 10, l: 90 });
  const d = PZ.newDoc();
  d.slides[0].els.push(PZ.make.image(d, { src: 'images/a.png', crop: { t: 12, r: 0, b: 0, l: 25 } }), PZ.make.image(d, { src: 'images/b.png' }));
  const [a, b] = PZ.normalizeDoc(plain(d)).slides[0].els.slice(-2);
  assert.deepEqual(plain(a.crop), { t: 12, r: 0, b: 0, l: 25 });
  assert.equal(b.crop, null);
});

test('safe links', () => {
  assert.equal(PZ.safeLink('https://a.b/c'), 'https://a.b/c');
  assert.equal(PZ.safeLink('#3'), '#3');
  assert.equal(PZ.safeLink('mailto:a@b.c'), 'mailto:a@b.c');
  assert.equal(PZ.safeLink('javascript:alert(1)'), '');
  assert.equal(PZ.safeLink('data:text/html,x'), '');
  assert.equal(PZ.safeLink('https://a.b/" onclick="x'), '');
});

test('image sources: Drive, S3, Dropbox, GitHub, relative, unsafe', () => {
  const r = (u) => PZ.resolveSrc(u).src;
  assert.equal(r('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing'), 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOp=w2400');
  assert.equal(r('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp'), 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOp=w2400');
  assert.equal(PZ.resolveSrc('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view').fallbacks.length, 2);
  assert.equal(r('s3://my-bucket/photos/a b.jpg'), 'https://my-bucket.s3.amazonaws.com/photos/a%20b.jpg');
  assert.equal(r('gs://bkt/x.png'), 'https://storage.googleapis.com/bkt/x.png');
  assert.equal(r('https://www.dropbox.com/s/abc/pic.jpg?dl=0'), 'https://www.dropbox.com/s/abc/pic.jpg?raw=1');
  assert.equal(r('https://github.com/u/r/blob/main/img/a.png'), 'https://raw.githubusercontent.com/u/r/main/img/a.png');
  assert.equal(r('images/photo.jpg'), 'images/photo.jpg');
  assert.equal(r('javascript:alert(1)'), '');
  assert.equal(r('data:text/html,<b>'), '');
  assert.equal(PZ.srcKind('https://bucket.s3.eu-west-3.amazonaws.com/a.png'), 's3');
  assert.equal(PZ.srcKind('../pics/a.png'), 'relative');
  const doc = { assets: { a1: 'data:image/png;base64,AA==' } };
  assert.equal(PZ.resolveSrc('asset:a1', doc).src, 'data:image/png;base64,AA==');
});

test('assets are deduplicated and garbage-collected', () => {
  const d = PZ.newDoc();
  const ref1 = PZ.addAsset(d, 'data:image/png;base64,AAAA');
  const ref2 = PZ.addAsset(d, 'data:image/png;base64,AAAA');
  assert.equal(ref1, ref2);
  PZ.addAsset(d, 'data:image/png;base64,BBBB');
  d.slides[0].els.push(PZ.make.image(d, { src: ref1 }));
  PZ.gcAssets(d);
  assert.deepEqual(Object.keys(d.assets), [ref1.slice(6)]);
});

test('keyframes: percent of slide → px, clips carried over, blur only when used', () => {
  const k = PZ.toKeyframes([{ x: 50, opacity: 0, clip: 'inset(0% 0% 0% 100%)' }, { offset: 0.5 }, { y: -10 }], 1920, 1080);
  assert.equal(k.length, 3);
  assert.match(k[0].transform, /^translate\(960px, 0px\)/);
  assert.match(k[2].transform, /translate\(0px, -108px\)/);
  assert.equal(k[1].clipPath, 'inset(0% 0% 0% 100%)');
  assert.equal(k[1].offset, 0.5);
  assert.equal(k[0].filter, undefined);
  assert.equal(PZ.toKeyframes([{ blur: 4 }], 100, 100)[1].filter, 'blur(0px)');
});

test('every built-in effect produces valid keyframes', () => {
  for (const fx of Object.values(PZ.EFFECTS)) {
    const lists = fx.kind === 'transition' ? [fx.in, fx.out] : [fx.frames];
    for (const l of lists) {
      const kf = PZ.toKeyframes(l, 1920, 1080);
      const kinds = new Set(kf.filter((x) => x.clipPath).map((x) => x.clipPath.split('(')[0]));
      assert.ok(kinds.size <= 1, fx.id + ' mixes clip-path kinds');
      if (kf.some((x) => x.clipPath)) assert.ok(kf.every((x) => x.clipPath), fx.id + ' has keyframes without clip');
    }
  }
});

test('easing presets and validation', () => {
  assert.equal(PZ.easing('smooth'), 'cubic-bezier(.65,0,.35,1)');
  assert.equal(PZ.easing('cubic-bezier(0.1, 0.2, 0.3, 1.5)'), 'cubic-bezier(0.1, 0.2, 0.3, 1.5)');
  assert.equal(PZ.easing('steps(4, end)'), 'steps(4, end)');
  assert.equal(PZ.easing('evil()'), 'cubic-bezier(.65,0,.35,1)');
});

test('animation steps: click / with / after', () => {
  const d = PZ.newDoc();
  const mk = (effect, trigger, order, extra) => PZ.make.text(d, { anim: Object.assign({ effect, trigger, order, delay: 0, duration: 500 }, extra) });
  const s = d.slides[0];
  s.els = [mk('fade-in', 'with', 1), mk('rise', 'after', 2), mk('pop', 'click', 3), mk('fade-out', 'with', 4, { delay: 100 }), mk('pulse', 'after', 5), PZ.make.text(d, {})];
  const steps = PZ.buildSteps(d, s);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].auto, true);
  assert.equal(steps[0].withSlide, true);
  assert.deepEqual(plain(steps[0].items.map((i) => i.start)), [0, 500]);
  assert.equal(steps[1].auto, false);
  s.els[0].anim.trigger = 'after';
  assert.equal(PZ.buildSteps(d, s)[0].withSlide, false);
  assert.deepEqual(plain(steps[1].items.map((i) => [i.kind, i.start])), [['in', 0], ['out', 100], ['emph', 600]]);
});

test('fun pack: every fun effect names a scene of its kind; custom copies keep the scene', () => {
  const fun = Object.values(PZ.EFFECTS).filter((e) => e.fun);
  assert.ok(fun.length >= 15);
  for (const fx of fun) {
    if (!fx.scene) continue;
    const sc = PZ.SCENES[fx.scene];
    assert.ok(sc, fx.id + ' scene exists');
    assert.equal(sc.kind, fx.kind === 'transition' ? 'transition' : 'element', fx.id + ' scene kind');
  }
  const copy = PZ.normalizeEffect(Object.assign({}, PZ.EFFECTS['fun-boom'], { id: 'custom-x' }));
  assert.equal(copy.scene, 'boom');
  assert.equal(copy.fun, undefined);
  assert.equal(PZ.normalizeEffect({ id: 'c', kind: 'in', frames: [], scene: 'bad scene!' }).scene, undefined);
});

test('keyframes: stretch (scaleX / scaleY) only when used', () => {
  const k = PZ.toKeyframes([{ scaleX: 1.2 }, {}], 100, 100);
  assert.match(k[0].transform, / scale\(1\.2, 1\)$/);
  assert.match(k[1].transform, / scale\(1, 1\)$/);
  assert.match(PZ.toKeyframes([{ scale: 2 }, {}], 100, 100)[0].transform, /rotateY\(0deg\) scale\(2\)$/);
});

test('imported PDF pages keep their page flag, and new slides do not copy their picture', () => {
  const d = PZ.newDoc({});
  d.slides[0].bg = { type: 'image', src: 'asset:a1', fit: 'contain', color: '#336699', page: true };
  const n = PZ.normalizeDoc(plain(d));
  assert.equal(n.slides[0].bg.page, true);
  assert.equal(PZ.normalizeDoc(plain(PZ.newDoc({}))).slides[0].bg.page, false);
  const next = PZ.slideBgFor(n, n.slides[0]);
  assert.equal(next.type, 'color');
  assert.equal(next.color, n.theme.bg);
  n.slides[0].bg.page = false;
  assert.deepEqual(plain(PZ.slideBgFor(n, n.slides[0])), plain(n.slides[0].bg));
});

test('copy to all slides puts the same element at the same place on every other slide, once', () => {
  const d = PZ.newDoc();
  d.slides = [PZ.newSlide(d, 'blank'), PZ.newSlide(d, 'blank'), PZ.newSlide(d, 'blank')];
  const [a, b, c] = d.slides;
  const fade = (order) => ({ effect: 'fade', trigger: 'click', duration: 600, delay: 0, easing: '', order });
  b.els.push(Object.assign(PZ.make.text(d, { x: 5, y: 5 }), { anim: fade(1) }));
  const logo = Object.assign(PZ.make.shape(d, { x: 40, y: 30, w: 120, h: 60 }), { anim: fade(3) });
  a.els.push(logo);
  assert.equal(PZ.copyToAllSlides(d, a, [logo]), 2);
  for (const s of [b, c]) {
    const copy = s.els.at(-1);
    assert.notEqual(copy.id, logo.id);
    assert.deepEqual({ ...copy, id: 0, anim: 0 }, { ...logo, id: 0, anim: 0 });
  }
  assert.equal(b.els.at(-1).anim.order, 2, 'plays after the slide\'s own animations');
  assert.equal(c.els.at(-1).anim.order, 1);
  assert.equal(a.els.length, 1, 'source slide untouched');
  assert.equal(PZ.copyToAllSlides(d, a, [logo]), 0, 'already everywhere');
});

// ---------------------------------------------------------------- groups
function groupDeck() {
  const d = PZ.newDoc();
  const s = d.slides[0];
  s.els = [
    PZ.make.shape(d, { x: 100, y: 100, w: 200, h: 100 }),
    PZ.make.text(d, { x: 400, y: 300, w: 300, h: 80, html: 'Hi', ts: 'body', anim: { effect: 'fade-in', trigger: 'click', duration: 600, delay: 0, easing: '', order: 2 } }),
    PZ.make.icon(d, { x: 800, y: 800, w: 50, h: 50, rot: 30, anim: { effect: 'zoom-in', trigger: 'click', duration: 600, delay: 0, easing: '', order: 1 } }),
  ];
  return d;
}

test('grouping puts elements in a box that fits them, in the stack place of the topmost', () => {
  const d = groupDeck(), s = d.slides[0];
  const [a, b, c] = s.els;
  const g = PZ.groupEls(d, s, [a, b]);
  assert.equal(s.els.length, 2);
  assert.equal(s.els[0], g);
  assert.equal(s.els[1], c);
  assert.deepEqual([g.x, g.y, g.w, g.h], [100, 100, 600, 280]);
  assert.deepEqual(g.els.map((e) => [e.x, e.y]), [[0, 0], [300, 200]]);
  assert.equal(g.anim.effect, 'fade-in', 'the group plays the animation of its elements');
  assert.ok(g.els.every((e) => e.anim === null));
  assert.equal(PZ.groupEls(d, s, [c]), null, 'one element is not a group');
});

test('ungrouping a turned group puts the elements where they showed, turned with it', () => {
  const d = groupDeck(), s = d.slides[0];
  const [a, b] = s.els;
  const before = [a, b].map((e) => ({ cx: e.x + e.w / 2, cy: e.y + e.h / 2 }));
  const g = PZ.groupEls(d, s, [a, b]);
  g.rot = 90; g.opacity = 0.5;
  const out = PZ.ungroup(s, g);
  assert.equal(s.els.length, 3);
  assert.deepEqual(out.map((e) => e.rot), [90, 90]);
  assert.deepEqual(out.map((e) => e.opacity), [0.5, 0.5]);
  // rotated a quarter turn around the group centre (400, 240)
  const rot = (p) => ({ cx: 400 - (p.cy - 240), cy: 240 + (p.cx - 400) });
  out.forEach((e, i) => {
    const want = rot(before[i]);
    assert.ok(Math.abs(e.x + e.w / 2 - want.cx) < 0.01 && Math.abs(e.y + e.h / 2 - want.cy) < 0.01);
  });
  assert.equal(out[0].anim.trigger, 'click');
  assert.equal(out[1].anim.trigger, 'with', 'the group animation plays on all of them at once');
});

test('groups survive normalisation, nested, and empty groups are dropped', () => {
  const d = groupDeck(), s = d.slides[0];
  const g = PZ.groupEls(d, s, s.els.slice(0, 2));
  const outer = PZ.groupEls(d, s, [g, s.els[1]]);
  s.els.push({ type: 'group', id: 'empty', x: 0, y: 0, w: 10, h: 10, els: [{ type: 'nope' }] });
  const n = PZ.normalizeDoc(plain(d));
  assert.equal(n.slides[0].els.length, 1);
  assert.deepEqual(plain(n.slides[0].els[0]), plain(outer));
  assert.equal(n.slides[0].els[0].els[0].els.length, 2);
  // too deep: cut
  let deep = { type: 'text', html: 'x', x: 0, y: 0, w: 10, h: 10 };
  for (let i = 0; i < 20; i++) deep = { type: 'group', x: 0, y: 0, w: 10, h: 10, els: [deep] };
  assert.equal(PZ.normalizeSlide({ els: [deep] }, d.theme).els.length, 0);
});

test('copies of groups get fresh ids inside, and image refs reach into groups', () => {
  const d = groupDeck(), s = d.slides[0];
  s.els.push(PZ.make.image(d, { x: 0, y: 0, w: 10, h: 10, src: PZ.addAsset(d, 'data:image/png;base64,AAAA') }));
  const g = PZ.groupEls(d, s, s.els.slice());
  const c = PZ.reId(g);
  const ids = (e) => [e.id].concat(e.els ? e.els.flatMap(ids) : []);
  assert.equal(new Set(ids(g).concat(ids(c))).size, ids(g).length * 2);
  const sc = PZ.reId(s);
  assert.notEqual(sc.els[0].els[0].id, g.els[0].id);
  assert.equal(PZ.imageRefs(d).length, 1);
  PZ.gcAssets(d);
  assert.equal(Object.keys(d.assets).length, 1, 'a picture inside a group keeps its asset');
});

test('copy to all slides adds a group once', () => {
  const d = groupDeck();
  d.slides.push(PZ.newSlide(d, 'blank'));
  const s = d.slides[0];
  const g = PZ.groupEls(d, s, s.els.slice(0, 2));
  assert.equal(PZ.copyToAllSlides(d, s, [g]), 1);
  assert.equal(PZ.copyToAllSlides(d, s, [g]), 0);
});

test('resizing a group scales its elements; an even resize scales their text too', () => {
  const d = groupDeck(), s = d.slides[0];
  const g = PZ.groupEls(d, s, s.els.slice(0, 2));
  const t0 = g.els[1].style.size;
  PZ.resizeGroup(g, 1200, 280);
  assert.deepEqual(g.els.map((e) => [e.x, e.w]), [[0, 400], [600, 600]]);
  assert.equal(g.els[1].style.size, t0);
  assert.equal(g.els[1].ts, 'body');
  PZ.resizeGroup(g, 600, 140, 0.5);
  assert.equal(g.els[1].style.size, t0 / 2);
  assert.equal(g.els[1].ts, undefined, 'no longer the size of its style');
});

test('a group box follows its elements without moving them on the slide', () => {
  const d = groupDeck(), s = d.slides[0];
  const g = PZ.groupEls(d, s, s.els.slice(0, 2));
  g.rot = 90;
  const at = (id) => PZ.slideBox(s.els, id);
  const before = g.els.map((e) => at(e.id));
  g.els[1].h += 100; // a text grew
  const grown = at(g.els[1].id);
  assert.ok(PZ.fitGroup(g));
  assert.equal(g.h, 380);
  assert.deepEqual(plain(at(g.els[0].id)), plain(before[0]));
  const now = at(g.els[1].id);
  assert.ok(Math.abs(now.x - grown.x) < 0.01 && Math.abs(now.y - grown.y) < 0.01);
  assert.equal(PZ.fitGroup(g), false);
});

test('removing an element from a group: a group of one is no group', () => {
  const d = groupDeck(), s = d.slides[0];
  const [a, b] = s.els;
  const g = PZ.groupEls(d, s, [a, b]);
  PZ.removeEls(s, new Set([b.id]));
  assert.equal(s.els.length, 2);
  assert.equal(s.els[0], a);
  assert.deepEqual([a.x, a.y], [100, 100]);
  assert.ok(!s.els.includes(g));
});

// ---------------------------------------------------------------- tables
test('tables: a new table is a full grid that survives normalisation', () => {
  const d = PZ.newDoc();
  const el = PZ.make.table(d, { rows: 2, cols: 3, x: 10, y: 20, w: 600, h: 200 });
  assert.equal(el.cells.length, 2);
  assert.ok(el.cells.every((r) => r.length === 3));
  assert.equal(el.cols.length, 3);
  d.slides[0].els.push(el);
  el.cells[1][2].html = '<b>42</b>';
  el.cells[0][0].fill = '#ff0000';
  const once = plain(PZ.normalizeDoc(plain(d)));
  assert.deepEqual(plain(once.slides[0].els[2]), plain(el));
  assert.deepEqual(plain(PZ.normalizeDoc(once)), once);
});

test('tables: untrusted data gives a rectangular grid, clean text and sane sizes', () => {
  const el = PZ.normalizeEl({ type: 'table', cells: [[{ html: '<img src=x onerror=alert(1)>a' }, { html: 'b' }], [{ html: 'c' }], 'junk'], cols: [1, -5], rows: 'x', fill: 'url(evil)', sw: 999 }, PZ.defaultTheme());
  assert.equal(el.cells.length, 2);
  assert.ok(el.cells.every((r) => r.length === 2));
  assert.equal(el.cells[1][1].html, '');
  assert.deepEqual(plain(el.cols), [0.5, 0.5]); // a bad weight: all even
  assert.deepEqual(plain(el.rows), [0.5, 0.5]);
  assert.equal(el.fill, '');
  assert.equal(el.sw, 40);
  const big = PZ.normalizeEl({ type: 'table', cells: Array.from({ length: 80 }, () => Array(40).fill({ html: '' })) }, PZ.defaultTheme());
  assert.equal(big.cells.length, PZ.TABLE_MAX.rows);
  assert.equal(big.cols.length, PZ.TABLE_MAX.cols);
});

test('tables: rows and columns are added and removed where asked', () => {
  const d = PZ.newDoc();
  const el = PZ.make.table(d, { rows: 2, cols: 2, h: 200, w: 400 });
  el.cells[0][0].html = 'A'; el.cells[0][1].html = 'B'; el.cells[1][0].html = 'C'; el.cells[1][1].html = 'D';
  assert.ok(PZ.tableInsert(el, 'row', 1));
  assert.equal(el.h, 299, 'a new row adds its height (99 px: the top line is no row)');
  assert.deepEqual(plain(el.cells.map((r) => r.map((c) => c.html))), [['A', 'B'], ['', ''], ['C', 'D']]);
  assert.ok(PZ.tableInsert(el, 'col', 0));
  assert.equal(el.w, 400, 'a new column shares the width');
  assert.deepEqual(plain(el.cells.map((r) => r.map((c) => c.html))), [['', 'A', 'B'], ['', '', ''], ['', 'C', 'D']]);
  assert.ok(Math.abs(el.cols.reduce((a, v) => a + v, 0) - 1) < 1e-3);
  assert.ok(PZ.tableRemove(el, 'row', 1));
  assert.equal(el.h, 200);
  assert.ok(PZ.tableRemove(el, 'col', 0));
  assert.deepEqual(plain(el.cells.map((r) => r.map((c) => c.html))), [['A', 'B'], ['C', 'D']]);
  assert.ok(PZ.tableRemove(el, 'col', 1));
  assert.equal(PZ.tableRemove(el, 'col', 0), false, 'the last column stays');
  assert.deepEqual(plain(el.cells.map((r) => r.map((c) => c.html))), [['A'], ['C']]);
});

test('tables: moving a line keeps both sides above the minimum; even shares', () => {
  const el = PZ.make.table(PZ.newDoc(), { rows: 2, cols: 3 });
  PZ.tableMoveLine(el, 'col', 0, 0.1);
  assert.ok(Math.abs(el.cols[0] - (1 / 3 + 0.1)) < 1e-3 && Math.abs(el.cols[1] - (1 / 3 - 0.1)) < 1e-3);
  PZ.tableMoveLine(el, 'col', 0, 5, 0.05);
  assert.ok(Math.abs(el.cols[1] - 0.05) < 1e-3);
  PZ.tableEven(el, 'col');
  assert.deepEqual(plain(el.cols), [0.3333, 0.3333, 0.3333]);
});

test('tables: fonts of cells count, group scaling reaches cells, properties paste between tables', () => {
  const d = PZ.newDoc();
  const a = PZ.make.table(d, { rows: 1, cols: 1 });
  a.cells[0][0].html = '<span style="font-family: Lora; font-size: 20px">x</span>';
  d.slides[0].els = [a];
  assert.ok(PZ.usedFonts(d).includes('Lora'));
  const b = PZ.make.table(d, { rows: 1, cols: 1, x: 500 });
  d.slides[0].els.push(b);
  const g = PZ.groupEls(d, d.slides[0], [a, b]);
  PZ.resizeGroup(g, g.w * 2, g.h * 2, 2);
  assert.match(g.els[0].cells[0][0].html, /font-size: 40px/);
  const s = d.slides[0];
  const [t1, t2] = PZ.ungroup(s, g);
  t1.hfill = '#123456'; t1.sw = 7;
  const p = PZ.propsOf(PZ.normalizeEl(plain(t1), d.theme));
  assert.equal(p.cells, undefined);
  assert.ok(PZ.pasteProps(d, s, t2, p, ['look']));
  assert.equal(t2.hfill, '#123456');
  assert.equal(t2.sw, 7);
  assert.notEqual(t2.cells, t1.cells, 'content stays');
});

test('tables: even rows by default; a growing row grows them all, or alone when rows are free', () => {
  const d = PZ.newDoc();
  const el = PZ.make.table(d, { rows: 3, cols: 2, h: 302, sw: 2 });
  assert.equal(el.evenRows, true);
  assert.deepEqual(plain(PZ.normalizeEl(Object.assign(plain(el), { rows: [0.2, 0.5, 0.3] }), d.theme).rows), [0.2, 0.4, 0.4], 'header kept, the others even');
  PZ.tableGrowRow(el, 1, 10);
  assert.equal(el.h, 322, 'every row but the header 10 px taller');
  PZ.tableGrowRow(el, 0, 30);
  assert.equal(el.h, 352, 'the header alone');
  assert.deepEqual(plain(PZ.tableTracks(el).map(Math.round)), [130, 110, 110]);
  assert.deepEqual(plain(PZ.normalizeEl(plain(el), d.theme).rows), plain(el.rows), 'a header of its own survives normalisation');
  el.header = false; PZ.tableFixRows(el);
  assert.ok(Math.abs(el.rows[0] - el.rows[1]) < 1e-3, 'without a header all rows are even');
  el.header = true;
  el.evenRows = false; el.h = 302; el.rows = [0.3333, 0.3333, 0.3333];
  PZ.tableGrowRow(el, 1, 100);
  assert.equal(el.h, 402);
  const tracks = el.rows.map((w) => Math.round(w * 400));
  assert.deepEqual(plain(tracks), [100, 200, 100], 'only that row grows');
  const free = PZ.normalizeEl(Object.assign(plain(el), { rows: [0.5, 0.25, 0.25] }), d.theme);
  assert.deepEqual(plain(free.rows), [0.5, 0.25, 0.25]);
});

test('tables: resizing a row keeps the rows below, the table height follows', () => {
  const el = PZ.make.table(PZ.newDoc(), { rows: 3, cols: 1, h: 302, sw: 2, evenRows: false });
  PZ.tableRowHeight(el, 0, 150);
  assert.equal(el.h, 352);
  assert.deepEqual(plain(PZ.tableTracks(el).map(Math.round)), [150, 100, 100]);
  PZ.tableInsert(el, 'row', 3);
  assert.equal(el.h, 469, 'a new row as tall as the average');
  PZ.tableRemove(el, 'row', 0);
  assert.deepEqual(plain(PZ.tableTracks(el).map(Math.round)), [100, 100, 117]);
});

// ---------------------------------------------------------------- charts
test('charts: a new chart has sample data and survives normalisation unchanged', () => {
  const d = PZ.newDoc();
  const el = PZ.make.chart(d, { kind: 'line', area: true, x: 10, y: 20, w: 900, h: 500 });
  assert.equal(el.labels.length, 4);
  assert.equal(el.series.length, 2);
  d.slides[0].els.push(el);
  el.colors = ['', '#ff0000'];
  el.series[1].values[2] = null;
  const once = plain(PZ.normalizeDoc(plain(d)));
  assert.deepEqual(plain(once.slides[0].els[2]), plain(el));
  assert.deepEqual(plain(PZ.normalizeDoc(once)), once);
});

test('charts: untrusted data gives one value per category, known options, sane sizes', () => {
  const el = PZ.normalizeEl({ type: 'chart', kind: 'radar', legend: 'left', labels: ['a', 2, { x: 1 }],
    series: [{ name: '<b>x</b>', values: [1, 'two', Infinity, 4] }, 'junk', ...Array(20).fill({ values: [1] })], colors: ['url(evil)', '#00ff00', ''] }, PZ.defaultTheme());
  assert.equal(el.kind, 'bar');
  assert.equal(el.legend, 'bottom');
  assert.deepEqual(plain(el.labels), ['a', '2', '']);
  assert.equal(el.series.length, PZ.CHART_MAX.series);
  assert.deepEqual(plain(el.series[0].values), [1, null, null]);
  assert.equal(el.series[0].name, '<b>x</b>', 'drawn as text, never as markup');
  assert.deepEqual(plain(el.series[1].values), [1, null, null]);
  assert.deepEqual(plain(el.colors), ['', '#00ff00']);
  const empty = PZ.normalizeEl({ type: 'chart' }, PZ.defaultTheme());
  assert.deepEqual(plain(empty.labels), ['']);
  assert.deepEqual(plain(empty.series), [{ name: '', values: [null] }]);
});

test('charts: numbers typed or pasted in English or French formats', () => {
  const cases = { '12': 12, '-3.5': -3.5, '3,5': 3.5, '0,125': 0.125, '1,234': 1234, '1,234.5': 1234.5, '1.234,5': 1234.5, '1 234 567': 1234567,
    '1 234,5': 1234.5, '12 %': 12, '€3.20': 3.2, '$ 1,200': 1200, '(15)': -15, '−4': -4, '1.234.567': 1234567, '+7': 7 };
  for (const [s, v] of Object.entries(cases)) assert.equal(PZ.parseNum(s), v, s);
  for (const s of ['', 'abc', '1,2,3', '1.2.3', '-', '.', 'n/a']) assert.equal(PZ.parseNum(s), null, s);
});

test('charts: the data grid round-trips; empty rows and columns at the end go', () => {
  const el = PZ.make.chart(PZ.newDoc(), { labels: ['A', 'B'], series: [{ name: 'S1', values: [1.5, null] }, { name: 'S2', values: [3, 4] }] });
  const g = PZ.chartGrid(el);
  assert.deepEqual(plain(g), [['', 'S1', 'S2'], ['A', '1.5', '3'], ['B', '', '4']]);
  g.push(['', '', '']);
  g.forEach((r) => r.push(''));
  const back = PZ.chartFromGrid(g);
  assert.deepEqual(plain(back), { labels: ['A', 'B'], series: [{ name: 'S1', values: [1.5, null] }, { name: 'S2', values: [3, 4] }] });
  const big = PZ.chartFromGrid(Array.from({ length: 100 }, (_, r) => Array.from({ length: 20 }, (_, c) => String(r + c))));
  assert.equal(big.labels.length, PZ.CHART_MAX.cats);
  assert.equal(big.series.length, PZ.CHART_MAX.series);
  assert.deepEqual(plain(PZ.chartFromGrid([])), { labels: [''], series: [{ name: '', values: [null] }] });
});

test('charts: a table gives a chart of its numbers; look pastes between charts, data stays', () => {
  const d = PZ.newDoc();
  const tb = PZ.make.table(d, { rows: 3, cols: 3 });
  [['', 'North', 'South'], ['2025', '<b>1 200</b>', '900'], ['2026', '1 350', 'n/a']].forEach((r, i) => r.forEach((v, j) => { tb.cells[i][j].html = v; }));
  const htmlToText = PZ.htmlToText; // needs a DOMParser: tags dropped instead
  PZ.htmlToText = (html) => html.replace(/<[^>]*>/g, '');
  let data;
  try { data = PZ.chartDataFromTable(tb); } finally { PZ.htmlToText = htmlToText; }
  assert.deepEqual(plain(data), { labels: ['2025', '2026'], series: [{ name: 'North', values: [1200, 1350] }, { name: 'South', values: [900, null] }] });
  const a = PZ.make.chart(d, { kind: 'pie', donut: true, colors: ['#123456'] });
  const b = PZ.make.chart(d, data);
  d.slides[0].els.push(a, b);
  assert.ok(PZ.pasteProps(d, d.slides[0], b, PZ.propsOf(a), ['look']));
  assert.equal(b.kind, 'pie');
  assert.deepEqual(plain(b.colors), ['#123456']);
  assert.deepEqual(plain(b.labels), ['2025', '2026'], 'content stays');
});

test('charts: round axis steps that cover the data', () => {
  assert.deepEqual(plain(PZ.niceTicks(0, 24, 5)), { lo: 0, hi: 25, step: 5, ticks: [0, 5, 10, 15, 20, 25] });
  assert.deepEqual(plain(PZ.niceTicks(-3, 7, 5).ticks), [-4, -2, 0, 2, 4, 6, 8]);
  assert.deepEqual(plain(PZ.niceTicks(-3, 7, 4).ticks), [-5, -2.5, 0, 2.5, 5, 7.5]);
  assert.deepEqual(plain(PZ.niceTicks(0.1, 0.3, 2).ticks), [0.1, 0.2, 0.3], 'no float noise');
  assert.deepEqual(plain(PZ.niceTicks(0, 0, 5).ticks), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.deepEqual(plain(PZ.niceTicks(5, 5, 5)).lo, 0);
  assert.equal(PZ.chartFmt(1500000, 500000, 1500000), '1.5M');
  assert.equal(PZ.chartFmt(2.5, 0.5), '2.5');
  assert.equal(PZ.chartFmt(2, 0.5), '2.0');
});

test('sankey: links survive normalisation; bad ones are cleaned', () => {
  const d = PZ.newDoc();
  const el = PZ.make.chart(d, { kind: 'sankey' });
  assert.ok(el.links.length >= 5);
  d.slides[0].els.push(el);
  const once = plain(PZ.normalizeDoc(plain(d)));
  assert.deepEqual(plain(once.slides[0].els[2]), plain(el));
  const bad = PZ.normalizeEl({ type: 'chart', kind: 'sankey', links: [{ from: 'a', to: 'b', value: 'x' }, 'junk', { from: 3, to: 'c', value: 2 }] }, PZ.defaultTheme());
  assert.deepEqual(plain(bad.links), [{ from: 'a', to: 'b', value: null }, { from: '', to: 'c', value: 2 }]);
});

test('sankey: grid in and out, a heading row is skipped, links from the series', () => {
  assert.deepEqual(plain(PZ.linksFromGrid([['From', 'To', 'Amount'], ['A', 'B', '1 200'], ['', '', ''], ['B', 'C', '3,5']])),
    [{ from: 'A', to: 'B', value: 1200 }, { from: 'B', to: 'C', value: 3.5 }]);
  const el = PZ.make.chart(PZ.newDoc(), { labels: ['A', 'B'], series: [{ name: 'X', values: [2, 0] }, { name: 'Y', values: [null, 5] }] });
  assert.deepEqual(plain(PZ.linksFromSeries(el)), [{ from: 'A', to: 'X', value: 2 }, { from: 'B', to: 'Y', value: 5 }]);
  el.links = PZ.linksFromSeries(el);
  assert.deepEqual(plain(PZ.linksGrid(el)), [['A', 'X', '2'], ['B', 'Y', '5']]);
  assert.deepEqual(plain(PZ.sankeyNodes(el)), ['A', 'X', 'B', 'Y']);
});

test('sankey layout: columns, node sizes, bands; cycles and bad flows dropped', () => {
  const links = [{ from: 'Salary', to: 'Budget', value: 30 }, { from: 'Gift', to: 'Budget', value: 10 }, { from: 'Budget', to: 'Rent', value: 25 },
    { from: 'Budget', to: 'Food', value: 15 }, { from: 'Gift', to: 'Food', value: 5 }, { from: 'Rent', to: 'Salary', value: 1 }, { from: 'A', to: 'A', value: 3 }, { from: 'x', to: 'y', value: 0 }];
  const L = PZ.sankeyLayout(links, { x0: 0, y0: 0, x1: 1000, y1: 500 }, 20, 10);
  assert.equal(L.dropped, 3, 'loop, zero flow, cycle');
  const n = Object.fromEntries(L.nodes.map((x) => [x.name, x]));
  assert.equal(n.Salary.col, 0); assert.equal(n.Budget.col, 1); assert.equal(n.Food.col, 2); assert.equal(n.Rent.col, 2);
  assert.equal(n.Gift.col, 0);
  assert.equal(n.Budget.value, 40);
  assert.equal(n.Food.value, 20);
  for (const x of L.nodes) assert.ok(x.y0 >= -1e-6 && x.y1 <= 500 + 1e-6, x.name + ' inside');
  const k = (x) => (x.y1 - x.y0) / x.value;
  assert.ok(Math.abs(k(n.Budget) - k(n.Food)) < 1e-6, 'one scale for all nodes');
  const out = n.Budget.outs.reduce((a, l) => a + l.width, 0);
  assert.ok(Math.abs(out - (n.Budget.y1 - n.Budget.y0)) < 1e-6, 'bands fill the node');
  assert.deepEqual(plain(PZ.sankeyLayout([], { x0: 0, y0: 0, x1: 10, y1: 10 }, 2, 1).nodes), []);
});

test('charts: values that do not fit go outside by default, kept apart and inside their range', () => {
  const d = PZ.newDoc();
  assert.equal(PZ.make.chart(d, { kind: 'pie' }).callouts, true, 'on for new charts');
  assert.equal(PZ.normalizeEl({ type: 'chart', kind: 'pie' }, d.theme).callouts, true, 'on for older charts');
  assert.equal(PZ.normalizeEl({ type: 'chart', kind: 'pie', callouts: false }, d.theme).callouts, false);
  const items = PZ.spreadLabels([{ pos: 10, size: 4 }, { pos: 11, size: 4 }, { pos: 50, size: 4 }], 0, 100);
  assert.deepEqual(items.map((i) => i.at), [10, 14, 50], 'pushed apart in order');
  const edge = PZ.spreadLabels([{ pos: 99, size: 4 }, { pos: 98, size: 4 }], 0, 100);
  assert.deepEqual(edge.map((i) => i.at), [94, 98], 'kept inside the top end');
  const full = PZ.spreadLabels([{ pos: 5, size: 6 }, { pos: 5, size: 6 }], 0, 10);
  assert.equal(full.filter((i) => i.at == null).length, 1, 'one that cannot fit is left out');
});

test('YouTube links: watch, short, shorts, live, embed, bare id; start and end times', () => {
  const id = 'dQw4w9WgXcQ';
  const v = (s) => plain(PZ.parseYouTube(s));
  assert.deepEqual(v(`https://www.youtube.com/watch?v=${id}`), { vid: id, start: 0, end: 0 });
  assert.deepEqual(v(`https://youtu.be/${id}?si=abc&t=90`), { vid: id, start: 90, end: 0 });
  assert.deepEqual(v(`youtube.com/watch?v=${id}&list=PL1&t=1m30s`), { vid: id, start: 90, end: 0 });
  assert.deepEqual(v(`https://m.youtube.com/shorts/${id}`), { vid: id, start: 0, end: 0 });
  assert.deepEqual(v(`https://www.youtube.com/live/${id}?feature=share`), { vid: id, start: 0, end: 0 });
  assert.deepEqual(v(`https://www.youtube-nocookie.com/embed/${id}?start=10&end=20`), { vid: id, start: 10, end: 20 });
  assert.deepEqual(v(`https://www.youtube.com/embed/${id}?start=30&end=20`), { vid: id, start: 30, end: 0 });
  assert.deepEqual(v(`https://www.youtube.com/watch?v=${id}#t=1h2m3s`), { vid: id, start: 3723, end: 0 });
  assert.deepEqual(v(id), { vid: id, start: 0, end: 0 });
  for (const bad of ['', 'hello', 'https://vimeo.com/123', `https://example.com/watch?v=${id}`, 'https://youtu.be/short', `javascript://youtu.be/${id}`, 'https://www.youtube.com/watch?v=bad"id<x>1'])
    assert.equal(PZ.parseYouTube(bad), null, bad);
});

test('video times: typed, YouTube style, formatted back', () => {
  assert.equal(PZ.parseTime('90'), 90);
  assert.equal(PZ.parseTime('1:30'), 90);
  assert.equal(PZ.parseTime('1:02:03'), 3723);
  assert.equal(PZ.parseTime('2m'), 120);
  assert.equal(PZ.parseTime('1h2m3s'), 3723);
  assert.equal(PZ.parseTime(12.7), 12);
  for (const bad of ['', 'abc', '1:75', '-5', '1.5m', null]) assert.equal(PZ.parseTime(bad), null, String(bad));
  assert.equal(PZ.fmtTime(90), '1:30');
  assert.equal(PZ.fmtTime(5), '0:05');
  assert.equal(PZ.fmtTime(3723), '1:02:03');
});

test('video elements: validated, embedded through youtube-nocookie with their options', () => {
  const d = PZ.newDoc();
  const el = PZ.make.video(d, { vid: 'dQw4w9WgXcQ', start: 10 });
  assert.deepEqual(plain(PZ.normalizeEl(plain(el), d.theme)), plain(el));
  const n = PZ.normalizeEl({ type: 'video', vid: '"><script>', start: -5, end: 3, autoplay: 1, controls: false, bc: 'red;x' }, d.theme);
  assert.equal(n.vid, '');
  assert.equal(n.start, 0);
  assert.equal(n.end, 3);
  assert.equal(n.autoplay, true);
  assert.equal(n.controls, false);
  assert.equal(n.bc, '#ffffff');
  assert.equal(PZ.normalizeEl({ type: 'video', vid: 'dQw4w9WgXcQ', start: 50, end: 20 }, d.theme).end, 0);
  assert.equal(PZ.videoSrc(el, false), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1&start=10');
  const all = Object.assign({}, el, { mute: true, loop: true, controls: false, end: 40 });
  assert.equal(PZ.videoSrc(all, true), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1&autoplay=1&mute=1&controls=0&start=10&end=40&loop=1&playlist=dQw4w9WgXcQ');
  assert.equal(PZ.videoPage(el), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s');
  assert.equal(PZ.videoOutside(el), 'https://yout-ube.com/watch?v=dQw4w9WgXcQ&t=10s');
  // copied properties keep the frame and playback options, not the video
  const p = PZ.propsOf(all);
  assert.equal(p.vid, undefined);
  assert.equal(p.start, undefined);
  assert.equal(p.mute, true);
});
