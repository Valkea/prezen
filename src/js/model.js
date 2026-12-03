/* PrezEn · model: the document format, element factories, defaults and validation.
 *
 * A presentation (doc) is plain JSON:
 *   { v:1, id, title, w, h, theme, textStyles:{id: preset}, tsPos?:{id: {x, y, w}}, slides:[slide], effects:{id: customEffect},
 *     assets:{id: dataURL}, password? }
 *   slide:   { id, bg, transition:{effect, duration, easing}, auto, hidden, notes, els:[element] }
 *   bg:      { type: color|gradient|image, color, color2, angle, radial, src, fit, overlay, overlayOpacity, page }
 *   element: { id, type:'text'|'image'|'shape'|'icon'|'group'|'table'|'chart'|'video', x, y, w, h, rot, opacity, locked, shadow, link, anim, ... }
 *   group:   { ..., els:[element] }: its elements are placed in the group's own box (x, y from its top-left corner,
 *            before its rotation) and move, turn, fade and animate with it. The box always fits them (PZ.fitGroup).
 * Coordinates are logical pixels of the slide (1920×1080 for 16:9) whatever the screen size.
 */
(function (PZ) {
  'use strict';

  PZ.ASPECTS = [
    { id: '16:9', name: 'Widescreen 16:9', w: 1920, h: 1080 },
    { id: '4:3', name: 'Standard 4:3', w: 1440, h: 1080 },
    { id: '16:10', name: '16:10', w: 1920, h: 1200 },
    { id: '1:1', name: 'Square 1:1', w: 1080, h: 1080 },
    { id: '9:16', name: 'Portrait 9:16 (stories)', w: 1080, h: 1920 },
    { id: 'A4', name: 'A4 landscape', w: 1754, h: 1240 },
  ];

  // Google Fonts are loaded on demand when online (and can be embedded on export); system stacks always work.
  const G = (name, spec, fallback) => ({ name, google: spec == null ? '' : spec, stack: `'${name}', ${fallback || 'sans-serif'}` });
  PZ.FONTS = [
    { name: 'System Sans', stack: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" },
    { name: 'System Serif', stack: "Georgia, Cambria, 'Times New Roman', serif" },
    { name: 'System Mono', stack: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace" },
    G('Inter', 'wght@300;400;500;600;700;800'),
    G('Poppins', 'wght@300;400;500;600;700;800'),
    G('Montserrat', 'wght@300;400;500;600;700;800'),
    G('Raleway', 'wght@300;400;500;600;700;800'),
    G('Lato', 'wght@300;400;700;900'),
    G('Open Sans', 'wght@300;400;500;600;700;800'),
    G('Roboto', 'wght@300;400;500;700;900'),
    G('Nunito', 'wght@300;400;600;700;800'),
    G('Work Sans', 'wght@300;400;500;600;700;800'),
    G('Space Grotesk', 'wght@300;400;500;600;700'),
    G('DM Sans', 'wght@400;500;700'),
    G('Oswald', 'wght@300;400;500;600;700'),
    G('Bebas Neue', '', 'Impact, sans-serif'),
    G('Anton', '', 'Impact, sans-serif'),
    G('Playfair Display', 'wght@400;600;700;800;900', 'Georgia, serif'),
    G('Merriweather', 'wght@300;400;700;900', 'Georgia, serif'),
    G('Lora', 'wght@400;500;600;700', 'Georgia, serif'),
    G('Roboto Slab', 'wght@300;400;500;700;900', 'Georgia, serif'),
    G('Abril Fatface', '', 'Georgia, serif'),
    G('Pacifico', '', 'cursive'),
    G('Caveat', 'wght@400;500;600;700', 'cursive'),
    G('Dancing Script', 'wght@400;500;600;700', 'cursive'),
    G('JetBrains Mono', 'wght@300;400;500;700', 'monospace'),
    G('Fira Code', 'wght@300;400;500;700', 'monospace'),
  ];
  const FONT_BY_NAME = new Map(PZ.FONTS.map((f) => [f.name, f]));
  PZ.font = (name) => FONT_BY_NAME.get(name);
  PZ.fontStack = function (name) {
    const f = FONT_BY_NAME.get(name);
    if (f) return f.stack;
    if (typeof name !== 'string' || !/^[\w \-]{1,60}$/.test(name)) return FONT_BY_NAME.get('Inter').stack;
    // a font of this computer (e.g. from an imported PDF): the generic family its name suggests when it is missing
    const generic = /mono|courier|consol|menlo|monaco|code/i.test(name) ? 'monospace'
      : /serif|times|roman|georgia|garamond|cambria|palatino|antiqua|baskerville|bodoni|didot|minion|caslon/i.test(name) && !/sans/i.test(name) ? 'serif' : 'sans-serif';
    return `'${name}', ${generic}`;
  };
  PZ.googleFontUrl = function (name) {
    const f = FONT_BY_NAME.get(name);
    if (!f || f.google == null) return '';
    return 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(f.name).replace(/%20/g, '+') + (f.google ? ':' + f.google : '') + '&display=swap';
  };

  /** Font names used anywhere in the doc (element styles and inline font-family in rich text). */
  PZ.usedFonts = function (doc) {
    const set = new Set([doc.theme && doc.theme.font].filter(Boolean));
    PZ.eachEl(doc, (el) => {
      if (el.style && el.style.font) set.add(el.style.font);
      for (const html of PZ.elHtmls(el)) {
        const re = /font-family:\s*([^;"]+)/gi;
        let m;
        while ((m = re.exec(html))) m[1].split(',').forEach((f) => set.add(f.trim().replace(/^['"]|['"]$/g, '').replace(/&quot;/g, '')));
      }
    });
    return Array.from(set).filter((n) => FONT_BY_NAME.has(n));
  };

  /** Inject <link> tags for the Google fonts a doc uses (no-op when already present or offline). */
  PZ.loadFonts = function (doc, targetDoc) {
    for (const name of PZ.usedFonts(doc)) PZ.loadFont(name, targetDoc);
  };

  /** Inject the <link> for one Google font (no-op for system stacks or when already there). */
  PZ.loadFont = function (name, targetDoc) {
    const d = targetDoc || document;
    const url = PZ.googleFontUrl(name);
    if (!url || d.querySelector(`link[data-pz-font="${CSS.escape(name)}"], style[data-pz-font="${CSS.escape(name)}"]`)) return;
    d.head.appendChild(PZ.h('link', { rel: 'stylesheet', href: url, 'data-pz-font': name }));
  };

  PZ.EASINGS = [
    { id: 'smooth', name: 'Smooth', css: 'cubic-bezier(.65,0,.35,1)' },
    { id: 'ease', name: 'Ease', css: 'ease' },
    { id: 'ease-in', name: 'Ease in', css: 'ease-in' },
    { id: 'ease-out', name: 'Ease out', css: 'ease-out' },
    { id: 'ease-in-out', name: 'Ease in-out', css: 'ease-in-out' },
    { id: 'linear', name: 'Linear', css: 'linear' },
    { id: 'expo-out', name: 'Expo out (fast start)', css: 'cubic-bezier(.16,1,.3,1)' },
    { id: 'snappy', name: 'Snappy', css: 'cubic-bezier(.2,.9,.1,1)' },
    { id: 'back-out', name: 'Overshoot', css: 'cubic-bezier(.34,1.56,.64,1)' },
    { id: 'back-in', name: 'Anticipate', css: 'cubic-bezier(.36,0,.66,-.56)' },
  ];
  /** CSS easing for a preset id or a cubic-bezier()/steps() string; anything else falls back to `def`. */
  PZ.easing = function (v, def) {
    const p = PZ.EASINGS.find((e) => e.id === v);
    if (p) return p.css;
    if (typeof v === 'string' && /^cubic-bezier\(\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*\)$/.test(v)) return v;
    if (typeof v === 'string' && /^steps\(\s*\d{1,3}\s*(,\s*(start|end|jump-start|jump-end|jump-none|jump-both)\s*)?\)$/.test(v)) return v;
    return def === undefined ? PZ.EASINGS[0].css : def;
  };

  PZ.SHADOWS = {
    '': { name: 'None' },
    soft: { name: 'Soft', box: '0 8px 30px rgba(0,0,0,.18)', drop: 'drop-shadow(0 8px 18px rgba(0,0,0,.2))' },
    medium: { name: 'Medium', box: '0 14px 40px rgba(0,0,0,.3)', drop: 'drop-shadow(0 12px 24px rgba(0,0,0,.32))' },
    hard: { name: 'Hard', box: '12px 12px 0 rgba(0,0,0,.85)', drop: 'drop-shadow(10px 10px 0 rgba(0,0,0,.85))' },
    glow: { name: 'Glow', box: '0 0 40px rgba(124,140,255,.75)', drop: 'drop-shadow(0 0 22px rgba(124,140,255,.85))' },
    text: { name: 'Text shadow', text: '0 3px 12px rgba(0,0,0,.45)' },
  };

  PZ.defaultTheme = () => ({ font: 'Inter', color: '#1d2433', accent: '#5b5bf0', accent2: '#ff6b6b', bg: '#ffffff' });

  PZ.defaultTextStyle = (theme, o) => Object.assign({
    font: (theme && theme.font) || 'Inter', size: 48, color: (theme && theme.color) || '#1d2433', bold: false,
    italic: false, underline: false, align: 'left', valign: 'top', lh: 1.25, ls: 0, bg: '', pad: 0, radius: 0, tshadow: '',
  }, o || {});

  const t = PZ.t;

  // ---------------------------------------------------------------- text styles (Title, Heading 1, Body…)
  /* A deck has one set of named text styles (doc.textStyles = {id: preset}). A text element linked to one
   * (el.ts = id) holds a copy of the preset's values in el.style, so rendering, the player and exports need
   * nothing more. Changing a preset updates every linked text of the deck. A linked text always matches its
   * style: changing one of those settings on the text alone makes it custom (the editor removes el.ts), and
   * normalizeDoc unlinks texts that do not match. Alignment, box and padding stay per text. */
  PZ.TEXT_STYLES = [
    { id: 'title', name: 'Title' }, { id: 'subtitle', name: 'Subtitle' },
    { id: 'h1', name: 'Heading 1' }, { id: 'h2', name: 'Heading 2' }, { id: 'h3', name: 'Heading 3' },
    { id: 'body', name: 'Body' }, { id: 'caption', name: 'Caption' }, { id: 'quote', name: 'Quote' },
  ];
  PZ.TS_KEYS = ['font', 'size', 'color', 'bold', 'italic', 'underline', 'lh', 'ls', 'tshadow'];
  const TS_IDS = new Set(PZ.TEXT_STYLES.map((s) => s.id));
  PZ.isTextStyle = (id) => typeof id === 'string' && TS_IDS.has(id);

  /** Default presets for a theme and a page height (sizes follow the height, like the layouts). */
  PZ.defaultTextStyles = function (theme, h) {
    theme = theme || PZ.defaultTheme();
    h = h || 1080;
    const muted = '#5c6577';
    const p = (size, o) => Object.assign({ font: theme.font || 'Inter', size: Math.round(h * size), color: theme.color || '#1d2433',
      bold: false, italic: false, underline: false, lh: 1.25, ls: 0, tshadow: '' }, o);
    return {
      title: p(0.1, { bold: true, lh: 1.1 }),
      subtitle: p(0.037, { color: muted }),
      h1: p(0.065, { bold: true, lh: 1.15 }),
      h2: p(0.05, { bold: true, lh: 1.2 }),
      h3: p(0.04, { bold: true }),
      body: p(0.037, { lh: 1.5 }),
      caption: p(0.026, { color: muted, lh: 1.3 }),
      quote: p(0.055, { font: 'Playfair Display', italic: true, lh: 1.3 }),
    };
  };

  /** The preset values of a style (only the TS_KEYS of a text style object). */
  PZ.pickTextStyle = (st) => { const o = {}; for (const k of PZ.TS_KEYS) o[k] = st[k]; return o; };

  /** True when a linked text does not match its style (then it should not be linked). */
  PZ.textStyleModified = function (doc, el) {
    const ts = el && el.ts && doc.textStyles && doc.textStyles[el.ts];
    return !!ts && PZ.TS_KEYS.some((k) => el.style[k] !== ts[k]);
  };

  /** Link a text element to a style and give it the style's values (id '' unlinks and keeps the look). */
  PZ.useTextStyle = function (doc, el, id) {
    if (!el || el.type !== 'text') return;
    const ts = PZ.isTextStyle(id) && doc.textStyles && doc.textStyles[id];
    if (!ts) { delete el.ts; return; }
    el.ts = id;
    Object.assign(el.style, PZ.pickTextStyle(ts));
  };

  /** Change a style (next: some or all of its values). Every text of the deck linked to it follows. */
  PZ.setTextStyle = function (doc, id, next) {
    const old = doc.textStyles && doc.textStyles[id];
    if (!old) return;
    const val = PZ.pickTextStyle(Object.assign({}, old, next));
    doc.textStyles[id] = val;
    PZ.eachEl(doc, (el) => { if (el.type === 'text' && el.ts === id) Object.assign(el.style, val); });
  };

  /** How many texts use each style: {id: count}. */
  PZ.textStyleUses = function (doc) {
    const n = {};
    PZ.eachEl(doc, (el) => { if (el.type === 'text' && el.ts) n[el.ts] = (n[el.ts] || 0) + 1; });
    return n;
  };

  /** After a theme change: the styles that used the old theme font or text colour take the new one. */
  PZ.followTheme = function (doc, oldTheme) {
    for (const { id } of PZ.TEXT_STYLES) {
      const cur = doc.textStyles[id], next = {};
      if (cur.font === oldTheme.font) next.font = doc.theme.font;
      if (cur.color === oldTheme.color) next.color = doc.theme.color;
      if (Object.keys(next).length) PZ.setTextStyle(doc, id, next);
    }
  };

  // ---------------------------------------------------------------- style positions
  /* A text style can have a place on the slide (doc.tsPos = {id: {x, y, w}}), taken from one of its texts. Texts of
   * that style snap to it when moved and can be sent there in one click. Nothing is pinned: a slide can still hold
   * several texts of one style, anywhere. */
  PZ.stylePos = (doc, id) => (doc && doc.tsPos && PZ.isTextStyle(id) && doc.tsPos[id]) || null;

  /** Make el's place the position of style id (el null forgets it). */
  PZ.setStylePos = function (doc, id, el) {
    if (!PZ.isTextStyle(id)) return;
    if (el) { doc.tsPos = doc.tsPos || {}; doc.tsPos[id] = { x: el.x, y: el.y, w: el.w }; }
    else if (doc.tsPos) { delete doc.tsPos[id]; if (!Object.keys(doc.tsPos).length) delete doc.tsPos; }
  };

  /** True when el sits at the position of its style (to the pixel: layouts and drags can leave fractions). */
  PZ.atStylePos = function (doc, el) {
    const p = el && PZ.stylePos(doc, el.ts);
    return !!p && Math.abs(el.x - p.x) < 0.5 && Math.abs(el.y - p.y) < 0.5 && Math.abs(el.w - p.w) < 0.5;
  };

  // ---------------------------------------------------------------- copy / paste properties
  /* "Copy properties" keeps an element without its content; "Paste properties" applies some groups of it to other
   * elements, which keep their own text, picture or icon. A group only reaches the elements it makes sense for:
   * the text format goes to texts and shapes, the fill, border and filters only between elements of the same type. */
  PZ.PROP_GROUPS = [
    { id: 'pos', name: 'Position' }, { id: 'size', name: 'Size' }, { id: 'rot', name: 'Rotation' },
    { id: 'text', name: 'Text format' }, { id: 'look', name: 'Appearance' }, { id: 'anim', name: 'Animation' },
  ];
  const LOOK_KEYS = { text: [], shape: ['fill', 'fill2', 'gangle', 'stroke', 'sw', 'dash', 'radius'], image: ['radius', 'bw', 'bc', 'filters'], icon: ['color', 'sw'], group: [],
    table: ['header', 'hfill', 'hcolor', 'fill', 'band', 'stroke', 'sw'], video: ['radius', 'bw', 'bc'], chart: ['kind', 'horiz', 'stack', 'area', 'dots', 'donut', 'legend', 'values', 'callouts', 'grid', 'colors'] };
  const CONTENT_KEYS = ['id', 'html', 'src', 'svg', 'name', 'alt', 'crop', 'link', 'locked', 'els', 'cells', 'labels', 'series', 'links', 'title', 'vid', 'start', 'end'];

  /** What "Copy properties" keeps of an element: everything but its content. */
  PZ.propsOf = function (el) {
    const c = PZ.clone(el);
    CONTENT_KEYS.forEach((k) => delete c[k]);
    return c;
  };

  /** Can group g of the copied properties p go to el? Locked elements keep their place, size and angle. */
  PZ.canPasteProps = function (p, el, g) {
    if (!p || !el) return false;
    if (g === 'pos' || g === 'size' || g === 'rot') return !el.locked;
    if (g === 'text') return !!p.style && !!el.style;
    return g === 'look' || g === 'anim';
  };

  /** Apply groups (ids of PZ.PROP_GROUPS) of the copied properties p to el, an element of slide s. True when el changed. */
  PZ.pasteProps = function (doc, s, el, p, groups) {
    const before = JSON.stringify(el);
    const has = (g) => groups.includes(g) && PZ.canPasteProps(p, el, g);
    if (has('pos')) { el.x = p.x; el.y = p.y; }
    if (has('size') && el.type === 'group') PZ.resizeGroup(el, p.w, p.h);
    else if (has('size')) {
      el.w = p.w; el.h = p.h;
      if (el.type === 'text') el.autoH = p.type === 'text' && p.autoH !== false; // another type gives a fixed height
    }
    if (has('rot')) el.rot = p.rot;
    if (has('text')) {
      // between texts (or between shapes) the whole format, box included; otherwise the type settings and alignment
      const keys = p.type === el.type ? Object.keys(el.style) : PZ.TS_KEYS.concat(['align', 'valign']);
      keys.forEach((k) => { if (k in p.style) el.style[k] = p.style[k]; });
      if (el.type === 'text') {
        const ts = p.type === 'text' ? p.ts : el.ts;
        if (ts) el.ts = ts; else delete el.ts;
        if (el.ts && (!PZ.isTextStyle(el.ts) || !doc.textStyles[el.ts] || PZ.textStyleModified(doc, el))) delete el.ts;
      }
    }
    if (has('look')) {
      el.shadow = p.shadow; el.opacity = p.opacity;
      if (p.type === el.type) LOOK_KEYS[el.type].forEach((k) => { el[k] = PZ.clone(p[k]); });
    }
    if (has('anim')) {
      if (!p.anim) el.anim = null;
      else {
        // an animated element keeps its turn; the others play last
        const order = el.anim ? el.anim.order : Math.max(0, ...s.els.filter((x) => x.anim && x !== el).map((x) => x.anim.order || 0)) + 1;
        el.anim = Object.assign(PZ.clone(p.anim), { order });
      }
    }
    return JSON.stringify(el) !== before;
  };

  /** Copy elements els (of slide `from`) to every other slide, same place and look, on top of what is there.
   * A slide that already holds an identical copy is skipped, so running it twice adds nothing.
   * Animated copies play after the slide's own animations. Returns the number of slides that got copies. */
  PZ.copyToAllSlides = function (doc, from, els) {
    const sig = (e) => JSON.stringify(Object.assign({}, e, { anim: e.anim ? Object.assign({}, e.anim, { order: 0 }) : null }), (k, v) => (k === 'id' ? '' : v));
    const sigs = els.map(sig);
    const animated = els.filter((e) => e.anim).sort((a, b) => (a.anim.order || 0) - (b.anim.order || 0));
    let n = 0;
    doc.slides.forEach((s) => {
      if (s === from) return;
      const there = new Set(s.els.map(sig));
      const todo = els.filter((e, i) => !there.has(sigs[i]));
      if (!todo.length) return;
      const base = Math.max(0, ...s.els.filter((x) => x.anim).map((x) => x.anim.order || 0));
      s.els.push(...todo.map((e) => {
        const c = PZ.reId(e);
        if (c.anim) c.anim.order = base + animated.indexOf(e) + 1;
        return c;
      }));
      n++;
    });
    return n;
  };

  PZ.newDoc = function (o) {
    o = o || {};
    const asp = PZ.ASPECTS.find((a) => a.id === o.aspect) || PZ.ASPECTS[0];
    // o.w / o.h give a custom page size (same bounds as normalizeDoc); otherwise the aspect preset decides
    const dim = (v, def) => (isFinite(v) && v > 0 ? PZ.clamp(Math.round(v), 100, 8000) : def);
    const doc = {
      v: 1, id: PZ.uid('d'), title: o.title || t('Untitled presentation'), w: dim(o.w, asp.w), h: dim(o.h, asp.h),
      theme: PZ.defaultTheme(), slides: [], effects: {}, assets: {}, created: Date.now(), updated: Date.now(),
    };
    doc.textStyles = PZ.defaultTextStyles(doc.theme, doc.h);
    doc.slides.push(PZ.newSlide(doc, 'title'));
    return doc;
  };

  /** Background for a slide added after `prev`: the same one, except the picture of an imported PDF page. */
  PZ.slideBgFor = (doc, prev) => (prev.bg.page && prev.bg.type === 'image' ? PZ.newSlide(doc).bg : PZ.clone(prev.bg));

  PZ.newSlide = function (doc, layout) {
    const s = {
      id: PZ.uid('s'), bg: { type: 'color', color: (doc.theme && doc.theme.bg) || '#ffffff' },
      transition: { effect: 'fade', duration: 700, easing: '' }, auto: 0, hidden: false, notes: '', els: [],
    };
    const L = PZ.LAYOUTS.find((l) => l.id === layout);
    if (L) s.els = L.make(doc);
    return s;
  };

  const base = (type, o) => Object.assign({ id: PZ.uid('e'), type, x: 100, y: 100, w: 400, h: 200, rot: 0, opacity: 1, locked: false, shadow: '', link: '', anim: null }, o);
  const SHAPE_TEXT = { color: '#ffffff', align: 'center', valign: 'middle', size: 40, pad: 20 };
  const styleOf = (doc, o, defaults) => PZ.defaultTextStyle(doc.theme, Object.assign({}, defaults, o && o.style));
  /** o.ts links the new text to a style of the doc: the style gives its values (o.style can still set alignment…). */
  const textOf = (doc, o) => {
    const ts = o && PZ.isTextStyle(o.ts) && doc.textStyles && doc.textStyles[o.ts];
    if (!ts) { const r = Object.assign({}, o); delete r.ts; return r; }
    return Object.assign({}, o, { style: Object.assign({}, o.style, PZ.pickTextStyle(ts)) });
  };
  PZ.make = {
    text: (doc, o) => { o = textOf(doc, o); return base('text', Object.assign({ html: 'Text', autoH: true }, o, { style: styleOf(doc, o) })); },
    /** o.vid: a YouTube video id; o.start / o.end: seconds (0: from the start / to the end). */
    video: (doc, o) => base('video', Object.assign({ vid: '', start: 0, end: 0, autoplay: false, mute: false, loop: false, controls: true, radius: 0, bw: 0, bc: '#ffffff' }, o)),
    image: (doc, o) => base('image', Object.assign({ src: '', fit: 'cover', pos: '50% 50%', radius: 0, bw: 0, bc: '#ffffff', alt: '', flip: false, filters: null, crop: null }, o)),
    shape: (doc, o) => base('shape', Object.assign({ shape: 'rect', fill: (doc.theme && doc.theme.accent) || '#5b5bf0', fill2: '', gangle: 135,
      stroke: '', sw: 0, dash: '', radius: 0, html: '' }, o, { style: styleOf(doc, o, SHAPE_TEXT) })),
    icon: (doc, o) => base('icon', Object.assign({ svg: '', name: '', color: (doc.theme && doc.theme.accent) || '#5b5bf0', sw: 0 }, o)),
    group: (doc, o) => base('group', Object.assign({ els: [] }, o)),
    /** o.rows / o.cols: how many (default 3 × 3), or the size weights of each; o.cells: the content, row by row. */
    table: (doc, o) => {
      o = Object.assign({}, o);
      const nr = Array.isArray(o.rows) ? o.rows.length : PZ.clamp(Math.round(N(o.rows, 3)), 1, PZ.TABLE_MAX.rows);
      const nc = Array.isArray(o.cols) ? o.cols.length : PZ.clamp(Math.round(N(o.cols, 3)), 1, PZ.TABLE_MAX.cols);
      const th = doc.theme || {};
      const el = base('table', Object.assign({
        header: true, evenRows: true, hfill: th.accent || '#5b5bf0', hcolor: '#ffffff', fill: '#ffffff', band: '#f1f3f8', stroke: '#d5d9e2', sw: 2,
      }, o, {
        rows: norm1(Array.isArray(o.rows) ? o.rows : Array(nr).fill(1)), cols: norm1(Array.isArray(o.cols) ? o.cols : Array(nc).fill(1)),
        cells: Array.from({ length: nr }, (_, r) => Array.from({ length: nc }, (_, c) => ({ html: (o.cells && o.cells[r] && o.cells[r][c] && o.cells[r][c].html) || '' }))),
        style: styleOf(doc, o, { size: Math.round(((doc.h || 1080) * 0.03)), pad: 14, valign: 'middle', lh: 1.25 }),
      }));
      return el;
    },
    /** o.labels / o.series: the data (default: a small sample to replace); o.kind: 'bar' | 'line' | 'pie'. */
    chart: (doc, o) => {
      o = Object.assign({}, o);
      const sample = o.series ? {} : { labels: [t('Q1'), t('Q2'), t('Q3'), t('Q4')],
        series: [{ name: t('This year'), values: [12, 19, 15, 24] }, { name: t('Last year'), values: [9, 13, 14, 17] }] };
      if (o.kind === 'sankey' && !o.links) {
        const B = t('Budget');
        sample.links = [[t('Salary'), B, 3000], [t('Freelance'), B, 800], [B, t('Rent'), 1100], [B, t('Food'), 600], [B, t('Transport'), 300],
          [B, t('Savings'), 1000], [B, t('Leisure'), 800]].map(([from, to, value]) => ({ from, to, value }));
      }
      return base('chart', Object.assign({ kind: 'bar', horiz: false, stack: false, area: false, dots: true, donut: false, title: '', legend: 'bottom',
        values: false, callouts: true, grid: true, colors: [], labels: [], series: [], links: [] }, sample, o, {
        style: styleOf(doc, o, { size: Math.round((doc.h || 1080) * 0.022), align: 'center' }),
      }));
    },
  };

  // ---------------------------------------------------------------- tables
  /* A table is one element: a grid of cells (cells[row][col] = {html, fill?}) whose column widths and row heights are
   * shares of its box (cols / rows: weights summing to 1). One text format (style) for all cells; the first row can
   * be a header (its fill and text colour), the other rows can alternate with a band colour. Cells can be smaller
   * than their text (it is clipped); while typing, the editor grows the row of the cell so the text shows.
   * evenRows (the default): every row has the same height, so resizing one resizes them all; a header row keeps a
   * height of its own. Resizing a row never takes room from the others: the table's height follows. */
  PZ.TABLE_MAX = { rows: 50, cols: 20 };
  const norm1 = (ws) => { const s = ws.reduce((a, v) => a + v, 0) || 1; return ws.map((v) => Math.round((v / s) * 10000) / 10000); };

  /** Add an empty row (kind 'row') or column ('col') at index i (0 = first, its count = after the last).
   * A new row makes the table taller by its height (the other rows keep theirs); a new column shares the width.
   * Returns false when the table is at its maximum size. */
  PZ.tableInsert = function (el, kind, i) {
    if (kind === 'row') {
      if (el.rows.length >= PZ.TABLE_MAX.rows) return false;
      i = PZ.clamp(i, 0, el.rows.length);
      const tr = PZ.tableTracks(el);
      const body = PZ.tableRowGroup(el, el.rows.length - 1); // even rows: the new one is as tall as the others
      const add = el.evenRows ? tr[body[0]] : tr.reduce((a, v) => a + v, 0) / tr.length;
      tr.splice(i, 0, add);
      el.cells.splice(i, 0, el.cols.map(() => ({ html: '' })));
      el.rows.splice(i, 0, 0); // keeps the count right for setTracks
      PZ.tableSetTracks(el, tr);
    } else {
      if (el.cols.length >= PZ.TABLE_MAX.cols) return false;
      i = PZ.clamp(i, 0, el.cols.length);
      el.cols.splice(i, 0, 1 / el.cols.length);
      el.cols = norm1(el.cols);
      el.cells.forEach((row) => row.splice(i, 0, { html: '' }));
    }
    return true;
  };

  /** Remove row or column i. The table gets shorter by that row; the other columns share the width of a removed one.
   * Returns false for the last row or column (delete the table instead). */
  PZ.tableRemove = function (el, kind, i) {
    const list = kind === 'row' ? el.rows : el.cols;
    if (list.length < 2 || i < 0 || i >= list.length) return false;
    if (kind === 'row') {
      const tr = PZ.tableTracks(el);
      tr.splice(i, 1);
      el.rows.splice(i, 1);
      el.cells.splice(i, 1);
      PZ.tableSetTracks(el, tr);
      PZ.tableFixRows(el);
    } else {
      el.cols.splice(i, 1);
      el.cells.forEach((row) => row.splice(i, 1));
      el.cols = norm1(el.cols);
    }
    return true;
  };

  /** Move the line between track i and i+1 (kind 'row' | 'col') by d, a share of the table's size; each keeps min. */
  PZ.tableMoveLine = function (el, kind, i, d, min) {
    const ws = kind === 'row' ? el.rows : el.cols;
    if (i < 0 || i >= ws.length - 1) return;
    min = min == null ? 0.02 : min;
    const pair = ws[i] + ws[i + 1];
    const a = PZ.clamp(ws[i] + d, Math.min(min, pair / 2), pair - Math.min(min, pair / 2));
    ws[i] = Math.round(a * 10000) / 10000;
    ws[i + 1] = Math.round((pair - a) * 10000) / 10000;
  };

  const lineW = (el) => (el.stroke ? el.sw || 0 : 0); // the top line of a table belongs to no row
  /** Row heights of a table, in pixels. */
  PZ.tableTracks = (el) => { const inner = el.h - lineW(el); return el.rows.map((w) => w * inner); };
  /** Set the row heights (pixels): the table's height follows. */
  PZ.tableSetTracks = function (el, tracks) {
    const sum = tracks.reduce((a, v) => a + v, 0);
    el.h = Math.max(1, Math.round(lineW(el) + sum));
    el.rows = norm1(tracks);
  };
  /** The rows that change height with row r: with evenRows the header alone, or all the other rows; else r alone. */
  PZ.tableRowGroup = function (el, r) {
    const n = el.rows.length;
    if (!el.evenRows) return [r];
    const head = el.header && n > 1;
    if (head && r === 0) return [0];
    return Array.from({ length: n - (head ? 1 : 0) }, (_, i) => i + (head ? 1 : 0));
  };
  /** Give row r (and the rows that go with it) a height of hh pixels; the table grows or shrinks, the rest stays. */
  PZ.tableRowHeight = function (el, r, hh) {
    if (r < 0 || r >= el.rows.length) return;
    const tr = PZ.tableTracks(el);
    PZ.tableRowGroup(el, r).forEach((i) => { tr[i] = Math.max(1, hh); });
    PZ.tableSetTracks(el, tr);
  };
  /** Make row r of a table d pixels taller (the rows that go with it too); the table grows by as much. */
  PZ.tableGrowRow = function (el, r, d) {
    if (!(d > 0) || r < 0 || r >= el.rows.length) return;
    PZ.tableRowHeight(el, r, PZ.tableTracks(el)[r] + d);
    el.h = Math.ceil(el.h);
  };
  /** With evenRows: the rows other than the header share one height (their total stays). */
  PZ.tableFixRows = function (el) {
    if (!el.evenRows || el.rows.length < 2) return;
    const s = el.header ? 1 : 0, body = el.rows.slice(s), each = body.reduce((a, v) => a + v, 0) / body.length;
    el.rows = norm1(el.rows.map((v, i) => (i < s ? v : each)));
  };

  /** Give every column (or row) the same share. */
  PZ.tableEven = function (el, kind) {
    const n = (kind === 'row' ? el.rows : el.cols).length;
    if (kind === 'row') el.rows = norm1(Array(n).fill(1)); else el.cols = norm1(Array(n).fill(1));
  };

  /** Every rich text of an element: its own, or the text of each cell of a table. */
  PZ.elHtmls = (el) => (el.type === 'table' ? el.cells.flat().map((c) => c.html) : el.html ? [el.html] : []);

  // ---------------------------------------------------------------- charts
  /* A chart is one element: categories (labels) and up to 8 series of numbers (null: no value), drawn by charts.js
   * as bars (side by side or stacked, upright or lying), lines (optional area and points) or a pie / donut (of the
   * first series). colors[i]: colour of series i (of slice i in a pie), missing or '' for the default palette.
   * One text format (style) for the title, labels and legend. */
  PZ.CHART_MAX = { cats: 60, series: 8, links: 200, colors: 24 };
  PZ.CHART_KINDS = ['bar', 'line', 'pie', 'sankey'];
  const LEGENDS = ['bottom', 'top', 'right', 'none'];

  /** A number typed or pasted from a spreadsheet: "1 234,5", "1,234.5", "12 %", "€3.2", "(15)", "−4". null if none. */
  PZ.parseNum = function (s) {
    if (typeof s === 'number') return isFinite(s) ? s : null;
    if (typeof s !== 'string') return null;
    let x = s.trim().replace(/[\s\u00a0\u202f']/g, '').replace(/[\u2212\u2013]/g, '-');
    let neg = false;
    if (/^\(.*\)$/.test(x)) { neg = true; x = x.slice(1, -1); }
    x = x.replace(/^([+-]?)[^\d.,+-]+/, '$1').replace(/[^\d.,]+$/, ''); // currency signs, %, units
    if (!/^[+-]?[\d.,]*\d[\d.,]*$/.test(x)) return null;
    const c = x.lastIndexOf(','), d = x.lastIndexOf('.'), many = (ch) => x.split(ch).length > 2;
    if (c >= 0 && d >= 0) x = c > d ? x.replace(/\./g, '').replace(',', '.') : x.replace(/,/g, '');
    else if (c >= 0) x = /^[+-]?[1-9]\d{0,2}(,\d{3})+$/.test(x) ? x.replace(/,/g, '') : many(',') ? '' : x.replace(',', '.');
    else if (d >= 0 && many('.')) x = /^[+-]?[1-9]\d{0,2}(\.\d{3})+$/.test(x) ? x.replace(/\./g, '') : '';
    const v = x ? Number(x) : NaN;
    return isFinite(v) ? (neg ? -v : v) : null;
  };
  /** A value as the data grid shows it (decimal comma in French). */
  const numText = (v) => (v == null ? '' : PZ.lang === 'fr' ? String(v).replace('.', ',') : String(v));

  /** The chart's data as a grid of strings: row 0 = '' then the series names, then one row per category
   *  (its label, then its values). */
  PZ.chartGrid = (el) => [[''].concat(el.series.map((s) => s.name))].concat(el.labels.map((l, i) => [l].concat(el.series.map((s) => numText(s.values[i])))));

  /** {labels, series} from a grid of strings laid out like chartGrid (empty rows and columns at the end dropped;
   *  at most CHART_MAX; text that is not a number counts as no value). */
  PZ.chartFromGrid = function (grid) {
    let rows = (Array.isArray(grid) ? grid : []).filter(Array.isArray).map((r) => r.map((c) => (c == null ? '' : String(c).trim())));
    const empty = (r) => r.every((c) => !c);
    while (rows.length > 1 && empty(rows[rows.length - 1])) rows.pop();
    let nc = Math.max(0, ...rows.map((r) => r.length));
    while (nc > 2 && rows.every((r) => !r[nc - 1])) nc--;
    const head = rows[0] || [];
    rows = rows.slice(1, PZ.CHART_MAX.cats + 1);
    if (!rows.length) rows = [['']];
    const ns = PZ.clamp(nc - 1, 1, PZ.CHART_MAX.series);
    return {
      labels: rows.map((r) => (r[0] || '').slice(0, 80)),
      series: Array.from({ length: ns }, (_, k) => ({ name: (head[k + 1] || '').slice(0, 80), values: rows.map((r) => PZ.parseNum(r[k + 1] || '')) })),
    };
  };
  /* A Sankey diagram (kind 'sankey') draws links [{from, to, value}] between named nodes instead of the series;
   * colors[i] is then the colour of node i (in order of first appearance). */
  /** Node names of a Sankey's links, in order of first appearance. */
  PZ.sankeyNodes = function (el) {
    const seen = new Set();
    (el.links || []).forEach((l) => [l.from, l.to].forEach((n) => { n = (n || '').trim(); if (n) seen.add(n); }));
    return Array.from(seen);
  };
  /** Links of the categories × series data: category → series, for each positive value. */
  PZ.linksFromSeries = (el) => el.labels.flatMap((l, i) => el.series.filter((s) => s.values[i] > 0 && l && s.name)
    .map((s) => ({ from: l, to: s.name, value: s.values[i] }))).slice(0, PZ.CHART_MAX.links);
  /** Links as a grid of strings (From, To, Amount) and back; a first row whose amount is no number is a heading. */
  PZ.linksGrid = (el) => el.links.map((l) => [l.from, l.to, numText(l.value)]);
  PZ.linksFromGrid = function (grid) {
    let rows = (Array.isArray(grid) ? grid : []).filter(Array.isArray).map((r) => [0, 1, 2].map((i) => (r[i] == null ? '' : String(r[i]).trim())));
    rows = rows.filter((r) => r.some(Boolean));
    if (rows.length && rows[0][2] && PZ.parseNum(rows[0][2]) == null) rows.shift();
    return rows.slice(0, PZ.CHART_MAX.links).map((r) => ({ from: r[0].slice(0, 80), to: r[1].slice(0, 80), value: PZ.parseNum(r[2]) }));
  };

  /** Chart data from a table element: its first row names the series, its first column the categories. */
  PZ.chartDataFromTable = (tb) => PZ.chartFromGrid(tb.cells.map((row) => row.map((c) => PZ.htmlToText(c.html).replace(/\s+/g, ' ').trim())));

  // ---------------------------------------------------------------- videos
  /* A video is a YouTube video shown in the slide: its picture in the editor, thumbnails and PDF; the YouTube player
   * (youtube-nocookie.com) in the slideshow, started by a click or as soon as it shows (autoplay). start / end in
   * seconds (0: from the beginning / to the end). */
  const YT_ID = /^[\w-]{11}$/;
  const VIDEO_MAX = 360000; // 100 hours

  /** Seconds from "90", "1:30", "1:02:03", "1m30s", "1h2m3s" (YouTube's t= values too). null if none. */
  PZ.parseTime = function (v) {
    if (typeof v === 'number') return isFinite(v) && v >= 0 ? Math.floor(v) : null;
    const s = String(v == null ? '' : v).trim().toLowerCase();
    let m = /^(\d+)(?::([0-5]?\d))?(?::([0-5]?\d))?$/.exec(s);
    if (m) return [m[1], m[2], m[3]].filter((x) => x != null).reduce((a, x) => a * 60 + Number(x), 0);
    m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
    return m && (m[1] || m[2] || m[3]) ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : null;
  };
  /** 90 → "1:30", 3723 → "1:02:03". */
  PZ.fmtTime = function (sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const hh = Math.floor(sec / 3600), mm = Math.floor(sec / 60) % 60, ss = String(sec % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };

  /** {vid, start, end} from a YouTube link (watch, youtu.be, shorts, live, embed; t= / start= / end=) or a bare video id.
   *  null when it is not one. */
  PZ.parseYouTube = function (s) {
    s = typeof s === 'string' ? s.trim() : '';
    if (YT_ID.test(s)) return { vid: s, start: 0, end: 0 };
    let u;
    try { u = new URL(/^[a-z][\w+.-]*:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    const parts = u.pathname.split('/').filter(Boolean);
    let vid = '';
    if (host === 'youtu.be') vid = parts[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (parts[0] === 'watch') vid = u.searchParams.get('v');
      else if (['embed', 'shorts', 'live', 'v', 'e'].includes(parts[0])) vid = parts[1];
    }
    if (!YT_ID.test(vid || '')) return null;
    const q = (k) => u.searchParams.get(k) || (new RegExp('[#&]' + k + '=([^&]+)').exec(u.hash) || [])[1];
    const start = PZ.parseTime(q('t') || q('start')) || 0, end = PZ.parseTime(q('end')) || 0;
    return { vid, start, end: end > start ? end : 0 };
  };

  /** The YouTube player's address for a video element; play: start playing at once. */
  PZ.videoSrc = function (el, play) {
    const q = ['rel=0', 'playsinline=1'];
    if (play) q.push('autoplay=1');
    if (el.mute) q.push('mute=1');
    if (!el.controls) q.push('controls=0');
    if (el.start) q.push('start=' + el.start);
    if (el.end) q.push('end=' + el.end);
    if (el.loop) q.push('loop=1', 'playlist=' + el.vid); // YouTube loops a playlist only: the video is its own
    return `https://www.youtube-nocookie.com/embed/${el.vid}?${q.join('&')}`;
  };
  /** The video's page on YouTube (at its start time). */
  PZ.videoPage = (el) => `https://www.youtube.com/watch?v=${el.vid}` + (el.start ? `&t=${el.start}s` : '');
  /** Where a video opens outside the page, when the page cannot play it (opened from a file): yout-ube.com sends it to
   *  YouTube's player with an address YouTube accepts, where a direct link to that player shows error 153. */
  PZ.videoOutside = (el) => `https://yout-ube.com/watch?v=${el.vid}` + (el.start ? `&t=${el.start}s` : '');
  /** Its picture (480 × 360; 16:9 videos have black bars that a 16:9 frame crops). */
  PZ.videoPoster = (el) => `https://i.ytimg.com/vi/${el.vid}/hqdefault.jpg`;
  /** Pages opened from a file have no address YouTube accepts: its player refuses to play there (error 153). */
  PZ.canEmbedVideo = () => typeof location === 'undefined' || /^https?:$/.test(location.protocol);

  // ---------------------------------------------------------------- groups
  /* A group is one element made of others: selected, moved, resized, turned, faded and animated as a whole.
   * Its elements keep their own look, text and angle; their x, y are measured from the group's top-left corner
   * (before the group's rotation), so the group's transform carries them everywhere: editor, player, print. */
  const rad = (a) => ((a || 0) * Math.PI) / 180;
  /** Point p of a group's own box, in the coordinates of the group's parent (the slide, or an outer group). */
  const outOf = (g, p) => {
    const c = Math.cos(rad(g.rot)), s = Math.sin(rad(g.rot)), dx = p.x - g.w / 2, dy = p.y - g.h / 2;
    return { x: g.x + g.w / 2 + dx * c - dy * s, y: g.y + g.h / 2 + dx * s + dy * c };
  };
  const bboxOf = (els) => {
    const x = Math.min(...els.map((e) => e.x)), y = Math.min(...els.map((e) => e.y));
    return { x, y, w: Math.max(...els.map((e) => e.x + e.w)) - x, h: Math.max(...els.map((e) => e.y + e.h)) - y };
  };
  const r2 = (v) => Math.round(v * 100) / 100;

  /** Deepest-first walk of el and the elements of the groups in it. */
  function walk(el, fn, parent) {
    if (el.type === 'group' && Array.isArray(el.els)) el.els.forEach((c) => walk(c, fn, el));
    fn(el, parent);
  }
  PZ.walkEl = (el, fn) => walk(el, fn);

  /** The element with this id in els or in their groups, or null. */
  PZ.findEl = function (els, id) {
    for (const e of els) {
      if (e.id === id) return e;
      if (e.type === 'group') { const f = PZ.findEl(e.els, id); if (f) return f; }
    }
    return null;
  };
  /** The groups holding the element id, outermost first, then the element; [] when not found. */
  PZ.elPath = function (els, id) {
    for (const e of els) {
      if (e.id === id) return [e];
      if (e.type === 'group') { const p = PZ.elPath(e.els, id); if (p.length) return [e].concat(p); }
    }
    return [];
  };

  /** Where element id of els shows on the slide: its box (centre kept) and its total angle. */
  PZ.slideBox = function (els, id) {
    const path = PZ.elPath(els, id);
    const el = path.pop();
    if (!el) return null;
    let c = { x: el.x + el.w / 2, y: el.y + el.h / 2 }, rot = el.rot || 0;
    for (let i = path.length - 1; i >= 0; i--) { c = outOf(path[i], c); rot += path[i].rot || 0; }
    return { x: c.x - el.w / 2, y: c.y - el.h / 2, w: el.w, h: el.h, rot: ((rot % 360) + 540) % 360 - 180 };
  };

  /** Make the box of group g (and of the groups in it) fit its elements exactly, without moving them on the slide.
   * Returns true when something changed. */
  PZ.fitGroup = function (g) {
    let changed = false;
    g.els.forEach((c) => { if (c.type === 'group' && PZ.fitGroup(c)) changed = true; });
    if (!g.els.length) return changed;
    const b = bboxOf(g.els);
    if (Math.abs(b.x) < 0.01 && Math.abs(b.y) < 0.01 && Math.abs(b.w - g.w) < 0.01 && Math.abs(b.h - g.h) < 0.01) return changed;
    const c = outOf(g, { x: b.x + b.w / 2, y: b.y + b.h / 2 }); // the new centre, where it is now
    g.els.forEach((e) => { e.x = r2(e.x - b.x); e.y = r2(e.y - b.y); });
    g.w = r2(b.w); g.h = r2(b.h); g.x = r2(c.x - b.w / 2); g.y = r2(c.y - b.h / 2);
    return true;
  };
  /** fitGroup for every group of a slide. */
  PZ.fitGroups = function (slide) {
    let changed = false;
    slide.els.forEach((e) => { if (e.type === 'group' && PZ.fitGroup(e)) changed = true; });
    return changed;
  };

  /** Scale what is inside an element by k (text size, padding, borders, corners…), for a group resized evenly. */
  function scaleLook(e, k) {
    const sc = (v) => r2(v * k);
    if (e.style) {
      e.style.size = PZ.clamp(sc(e.style.size), 4, 1000); e.style.pad = sc(e.style.pad); e.style.radius = sc(e.style.radius); e.style.ls = sc(e.style.ls);
      delete e.ts; // the text no longer has its style's size
    }
    const fs = (html) => html.replace(/font-size:\s*([\d.]+)px/gi, (m, v) => 'font-size: ' + sc(+v) + 'px');
    if (e.html) e.html = fs(e.html);
    if (e.type === 'table') { e.cells.forEach((row) => row.forEach((c) => { c.html = fs(c.html); })); e.sw = sc(e.sw); }
    if (e.type === 'shape') { e.sw = sc(e.sw); e.radius = sc(e.radius); }
    if (e.type === 'image' || e.type === 'video') { e.bw = sc(e.bw); e.radius = sc(e.radius); }
  }

  /** Resize group g to w × h, its elements following (from the top-left corner of the group, which stays).
   * k (default 1) also scales their text, borders and corners: the factor of an even resize. */
  PZ.resizeGroup = function (g, w, h, k) {
    const sx = w / g.w, sy = h / g.h;
    const go = (els) => els.forEach((e) => {
      e.x = r2(e.x * sx); e.y = r2(e.y * sy); e.w = Math.max(1, r2(e.w * sx)); e.h = Math.max(1, r2(e.h * sy));
      if (k && k !== 1) scaleLook(e, k);
      if (e.type === 'group') go(e.els);
    });
    go(g.els);
    g.w = w; g.h = h;
  };

  /** A group of elements els of slide s, in their place on the slide; it takes the place of the topmost one in the stack.
   * The group plays the first animation of its elements (theirs are dropped). Returns the group, or null (fewer than 2). */
  PZ.groupEls = function (doc, s, els) {
    const set = new Set(els);
    const inOrder = s.els.filter((e) => set.has(e));
    if (inOrder.length < 2) return null;
    const b = bboxOf(inOrder);
    const first = inOrder.filter((e) => e.anim).sort((a, z) => (a.anim.order || 0) - (z.anim.order || 0))[0];
    const g = PZ.make.group(doc, { x: b.x, y: b.y, w: b.w, h: b.h, anim: first ? PZ.clone(first.anim) : null });
    g.els = inOrder.map((e) => Object.assign(e, { x: r2(e.x - b.x), y: r2(e.y - b.y), anim: null, locked: false }));
    const top = s.els.indexOf(inOrder[inOrder.length - 1]);
    s.els.splice(top, 1, g);
    s.els = s.els.filter((e) => !set.has(e));
    return g;
  };

  /** Put the elements of group g (of slide s) back on the slide, where they show now, in its place in the stack.
   * They take its angle, opacity, shadow, link and lock; its animation plays on all of them at once. Returns them. */
  PZ.ungroup = function (s, g) {
    const i = s.els.indexOf(g);
    if (i < 0 || g.type !== 'group') return [];
    const out = g.els.map((e, n) => {
      const c = outOf(g, { x: e.x + e.w / 2, y: e.y + e.h / 2 });
      e.x = r2(c.x - e.w / 2); e.y = r2(c.y - e.h / 2);
      e.rot = (((e.rot || 0) + (g.rot || 0)) % 360 + 540) % 360 - 180;
      e.opacity = r2(e.opacity * g.opacity);
      e.shadow = e.shadow || g.shadow;
      e.link = e.link || g.link;
      e.locked = g.locked;
      e.anim = g.anim ? Object.assign(PZ.clone(g.anim), n ? { trigger: 'with' } : {}) : null;
      return e;
    });
    s.els.splice(i, 1, ...out);
    return out;
  };

  /** Remove the elements with these ids from slide s, also from inside groups; a group left empty goes too,
   * one left with a single element gives it back to the slide (or outer group). */
  PZ.removeEls = function (s, ids) {
    const prune = (els) => {
      let out = els.filter((e) => !ids.has(e.id));
      out.forEach((e) => { if (e.type === 'group') e.els = prune(e.els); });
      out = out.flatMap((e) => {
        if (e.type !== 'group' || e.els.length > 1) return [e];
        if (!e.els.length) return [];
        return PZ.ungroup({ els: [e] }, e); // a single element left: no longer a group
      });
      return out;
    };
    s.els = prune(s.els);
    PZ.fitGroups(s);
  };

  // ---------------------------------------------------------------- layouts for new slides
  const T = (doc, o) => PZ.make.text(doc, o);
  PZ.LAYOUTS = [
    { id: 'blank', name: 'Blank', make: () => [] },
    {
      id: 'title', name: 'Title', make: (d) => [
        T(d, { x: d.w * 0.1, y: d.h * 0.34, w: d.w * 0.8, h: d.h * 0.18, html: t('Presentation title'), ts: 'title', style: { align: 'center', valign: 'middle' } }),
        T(d, { x: d.w * 0.15, y: d.h * 0.55, w: d.w * 0.7, h: d.h * 0.08, html: t('Subtitle or author'), ts: 'subtitle', style: { align: 'center' } }),
      ],
    },
    {
      id: 'title-content', name: 'Title & content', make: (d) => [
        T(d, { x: d.w * 0.07, y: d.h * 0.08, w: d.w * 0.86, h: d.h * 0.13, html: t('Slide title'), ts: 'h1' }),
        T(d, { x: d.w * 0.07, y: d.h * 0.26, w: d.w * 0.86, h: d.h * 0.6, html: `<ul><li>${t('First point')}</li><li>${t('Second point')}</li><li>${t('Third point')}</li></ul>`, ts: 'body' }),
      ],
    },
    {
      id: 'section', name: 'Section', make: (d) => [
        PZ.make.shape(d, { x: d.w * 0.07, y: d.h * 0.38, w: d.w * 0.012, h: d.h * 0.24, radius: 8 }),
        T(d, { x: d.w * 0.1, y: d.h * 0.36, w: d.w * 0.8, h: d.h * 0.16, html: t('Section title'), ts: 'title', style: { valign: 'middle' } }),
        T(d, { x: d.w * 0.1, y: d.h * 0.52, w: d.w * 0.8, h: d.h * 0.08, html: t('A short introduction'), ts: 'subtitle' }),
      ],
    },
    {
      id: 'two-col', name: 'Two columns', make: (d) => [
        T(d, { x: d.w * 0.07, y: d.h * 0.08, w: d.w * 0.86, h: d.h * 0.13, html: t('Comparison'), ts: 'h1' }),
        T(d, { x: d.w * 0.07, y: d.h * 0.27, w: d.w * 0.4, h: d.h * 0.55, html: `<b>${t('Left')}</b><ul><li>${t('Point one')}</li><li>${t('Point two')}</li></ul>`, ts: 'body' }),
        T(d, { x: d.w * 0.53, y: d.h * 0.27, w: d.w * 0.4, h: d.h * 0.55, html: `<b>${t('Right')}</b><ul><li>${t('Point one')}</li><li>${t('Point two')}</li></ul>`, ts: 'body' }),
      ],
    },
    {
      id: 'image-right', name: 'Text & image', make: (d) => [
        T(d, { x: d.w * 0.07, y: d.h * 0.12, w: d.w * 0.4, h: d.h * 0.14, html: t('Slide title'), ts: 'h1' }),
        T(d, { x: d.w * 0.07, y: d.h * 0.3, w: d.w * 0.4, h: d.h * 0.5, html: t('Describe the picture, or tell a story around it.'), ts: 'body' }),
        PZ.make.image(d, { x: d.w * 0.53, y: d.h * 0.1, w: d.w * 0.4, h: d.h * 0.8, radius: 24 }),
      ],
    },
    {
      id: 'quote', name: 'Quote', make: (d) => [
        T(d, { x: d.w * 0.12, y: d.h * 0.12, w: d.w * 0.2, h: d.h * 0.25, html: '“', style: { size: Math.round(d.h * 0.3), bold: true, color: (d.theme && d.theme.accent) || '#5b5bf0', font: (d.textStyles && d.textStyles.quote.font) || 'Playfair Display', lh: 1 } }),
        T(d, { x: d.w * 0.14, y: d.h * 0.32, w: d.w * 0.72, h: d.h * 0.3, html: t('A memorable sentence that sums up your message.'), ts: 'quote' }),
        T(d, { x: d.w * 0.14, y: d.h * 0.68, w: d.w * 0.72, h: d.h * 0.06, html: t('— Someone wise'), ts: 'caption' }),
      ],
    },
  ];

  // ---------------------------------------------------------------- validation (shared links and files are untrusted)
  const TYPES = new Set(['text', 'image', 'shape', 'icon', 'group', 'table', 'chart', 'video']);
  const GROUP_DEPTH = 8;
  const ALIGN = new Set(['left', 'center', 'right', 'justify']);
  const VALIGN = new Set(['top', 'middle', 'bottom']);
  const FITS = new Set(['cover', 'contain', 'fill']);

  /** Image crop: percent cut from each edge of the picture (as shown, mirror included); at least 10 % stays visible. */
  PZ.CROP_MAX = 90;
  PZ.normCrop = function (c) {
    if (!c || typeof c !== 'object') return null;
    const v = (k) => PZ.round(PZ.clamp(PZ.num(c[k], 0), 0, PZ.CROP_MAX), 2);
    const t = v('t'), l = v('l'), b = Math.min(v('b'), PZ.CROP_MAX - t), r = Math.min(v('r'), PZ.CROP_MAX - l);
    return t || r || b || l ? { t, r, b, l } : null;
  };
  const TRIGGERS = new Set(['click', 'with', 'after']);
  const N = PZ.num, S = PZ.str, C = (v, d) => (typeof v === 'string' && PZ.isColor(v) ? v : d);
  const id = (v, p) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : PZ.uid(p));

  function normStyle(st, theme, defaults) {
    st = st && typeof st === 'object' ? st : {};
    const d = PZ.defaultTextStyle(theme, defaults);
    return {
      font: typeof st.font === 'string' && /^[\w \-]{1,60}$/.test(st.font) ? st.font : d.font,
      size: PZ.clamp(N(st.size, d.size), 4, 1000), color: C(st.color, d.color), bold: !!st.bold, italic: !!st.italic,
      underline: !!st.underline, align: ALIGN.has(st.align) ? st.align : d.align, valign: VALIGN.has(st.valign) ? st.valign : d.valign,
      lh: PZ.clamp(N(st.lh, d.lh), 0.5, 4), ls: PZ.clamp(N(st.ls, 0), -20, 100), bg: C(st.bg, ''), pad: PZ.clamp(N(st.pad, d.pad), 0, 400),
      radius: PZ.clamp(N(st.radius, 0), 0, 1000), tshadow: PZ.SHADOWS[st.tshadow] ? st.tshadow : '',
    };
  }

  function normAnim(a) {
    if (!a || typeof a !== 'object' || typeof a.effect !== 'string' || !a.effect) return null;
    return {
      effect: S(a.effect, '', 60), trigger: TRIGGERS.has(a.trigger) ? a.trigger : 'click',
      duration: PZ.clamp(N(a.duration, 600), 0, 20000), delay: PZ.clamp(N(a.delay, 0), 0, 60000),
      easing: S(a.easing, '', 80), order: N(a.order, 0),
    };
  }

  PZ.normalizeEl = function (e, theme, depth) {
    if (!e || typeof e !== 'object' || !TYPES.has(e.type)) return null;
    depth = depth || 0;
    if (e.type === 'group' && depth >= GROUP_DEPTH) return null;
    const el = {
      id: id(e.id, 'e'), type: e.type, x: N(e.x, 0), y: N(e.y, 0), w: Math.max(1, N(e.w, 100)), h: Math.max(1, N(e.h, 100)),
      rot: N(e.rot, 0) % 360, opacity: PZ.clamp(N(e.opacity, 1), 0, 1), locked: !!e.locked,
      shadow: PZ.SHADOWS[e.shadow] ? e.shadow : '', link: PZ.safeLink ? PZ.safeLink(e.link) : '', anim: normAnim(e.anim),
    };
    if (e.type === 'text') {
      el.html = S(e.html, '', 50000); el.autoH = e.autoH !== false; el.style = normStyle(e.style, theme);
      if (PZ.isTextStyle(e.ts)) el.ts = e.ts;
    } else if (e.type === 'image') {
      el.src = S(e.src, '', 8000000); el.fit = FITS.has(e.fit) ? e.fit : 'cover';
      el.pos = typeof e.pos === 'string' && /^\d{1,3}% \d{1,3}%$/.test(e.pos) ? e.pos : '50% 50%';
      el.radius = PZ.clamp(N(e.radius, 0), 0, 2000); el.bw = PZ.clamp(N(e.bw, 0), 0, 200); el.bc = C(e.bc, '#ffffff');
      el.alt = S(e.alt, '', 500); el.flip = !!e.flip;
      el.crop = PZ.normCrop(e.crop);
      const f = e.filters && typeof e.filters === 'object' ? e.filters : null;
      el.filters = f ? { brightness: PZ.clamp(N(f.brightness, 100), 0, 300), contrast: PZ.clamp(N(f.contrast, 100), 0, 300),
        saturate: PZ.clamp(N(f.saturate, 100), 0, 300), grayscale: PZ.clamp(N(f.grayscale, 0), 0, 100), blur: PZ.clamp(N(f.blur, 0), 0, 50) } : null;
    } else if (e.type === 'shape') {
      el.shape = typeof e.shape === 'string' && /^[\w-]{1,30}$/.test(e.shape) ? e.shape : 'rect';
      el.fill = C(e.fill, ''); el.fill2 = C(e.fill2, ''); el.gangle = N(e.gangle, 135); el.stroke = C(e.stroke, ''); el.sw = PZ.clamp(N(e.sw, 0), 0, 200);
      el.dash = ['', 'dash', 'dot'].includes(e.dash) ? e.dash : ''; el.radius = PZ.clamp(N(e.radius, 0), 0, 2000);
      el.html = S(e.html, '', 50000);
      el.style = normStyle(e.style, theme, { color: '#ffffff', align: 'center', valign: 'middle', size: 40, pad: 20 });
    } else if (e.type === 'icon') {
      el.svg = S(e.svg, '', 200000); el.name = S(e.name, '', 120); el.color = C(e.color, '#1d2433'); el.sw = PZ.clamp(N(e.sw, 0), 0, 10);
    } else if (e.type === 'group') {
      // inside a group, the elements move and animate with it (no animation or lock of their own); an empty group
      // is kept here (copied properties have no elements) and dropped from slides by normalizeSlide
      el.els = normEls(e.els, theme, depth + 1).map((c) => Object.assign(c, { anim: null, locked: false }));
    } else if (e.type === 'table') normTable(el, e, theme);
    else if (e.type === 'chart') normChart(el, e, theme);
    else if (e.type === 'video') {
      el.vid = typeof e.vid === 'string' && YT_ID.test(e.vid) ? e.vid : '';
      el.start = Math.floor(PZ.clamp(N(e.start, 0), 0, VIDEO_MAX));
      const end = Math.floor(PZ.clamp(N(e.end, 0), 0, VIDEO_MAX));
      el.end = end > el.start ? end : 0;
      el.autoplay = !!e.autoplay; el.mute = !!e.mute; el.loop = !!e.loop; el.controls = e.controls !== false;
      el.radius = PZ.clamp(N(e.radius, 0), 0, 2000); el.bw = PZ.clamp(N(e.bw, 0), 0, 200); el.bc = C(e.bc, '#ffffff');
    }
    return el;
  };

  /** Size weights of a table's rows or columns: n positive shares summing to 1 (equal ones when unusable). */
  function normTracks(ws, n) {
    ws = Array.isArray(ws) ? ws.slice(0, n).map((v) => (isFinite(v) && v > 0 ? +v : 0)) : [];
    while (ws.length < n) ws.push(0);
    const s = ws.reduce((a, v) => a + v, 0);
    if (!s || ws.some((v) => !v)) return norm1(Array(n).fill(1));
    return norm1(ws);
  }
  /** A table: a full grid of cells (missing ones empty), at most TABLE_MAX, its tracks matching the grid. */
  function normTable(el, e, theme) {
    const raw = Array.isArray(e.cells) ? e.cells.filter(Array.isArray).slice(0, PZ.TABLE_MAX.rows) : [];
    const nr = PZ.clamp(raw.length || (Array.isArray(e.rows) ? e.rows.length : 0) || 1, 1, PZ.TABLE_MAX.rows);
    const nc = PZ.clamp(Math.max(0, ...raw.map((r) => r.length)) || (Array.isArray(e.cols) ? e.cols.length : 0) || 1, 1, PZ.TABLE_MAX.cols);
    el.rows = normTracks(e.rows, nr);
    el.cols = normTracks(e.cols, nc);
    el.cells = Array.from({ length: nr }, (_, r) => Array.from({ length: nc }, (_, c) => {
      const x = raw[r] && raw[r][c] && typeof raw[r][c] === 'object' ? raw[r][c] : {};
      const cell = { html: S(x.html, '', 20000) };
      if (C(x.fill, '')) cell.fill = x.fill;
      return cell;
    }));
    el.header = e.header !== false; el.evenRows = e.evenRows !== false;
    PZ.tableFixRows(el);
    el.hfill = C(e.hfill, ''); el.hcolor = C(e.hcolor, '#ffffff');
    el.fill = C(e.fill, ''); el.band = C(e.band, ''); el.stroke = C(e.stroke, ''); el.sw = PZ.clamp(N(e.sw, 0), 0, 40);
    el.style = normStyle(e.style, theme, { size: 32, pad: 14, valign: 'middle' });
  }

  /** A chart: one to CHART_MAX series, as many values as categories (finite numbers or null), known options. */
  function normChart(el, e, theme) {
    el.kind = PZ.CHART_KINDS.includes(e.kind) ? e.kind : 'bar';
    el.horiz = !!e.horiz; el.stack = !!e.stack; el.area = !!e.area; el.dots = e.dots !== false; el.donut = !!e.donut;
    el.values = !!e.values; el.callouts = e.callouts !== false; el.grid = e.grid !== false;
    el.legend = LEGENDS.includes(e.legend) ? e.legend : 'bottom';
    el.title = S(e.title, '', 200);
    const raw = Array.isArray(e.series) ? e.series.filter((s) => s && typeof s === 'object').slice(0, PZ.CHART_MAX.series) : [];
    const labels = Array.isArray(e.labels) ? e.labels.slice(0, PZ.CHART_MAX.cats) : [];
    const n = PZ.clamp(labels.length || Math.max(0, ...raw.map((s) => (Array.isArray(s.values) ? s.values.length : 0))), 1, PZ.CHART_MAX.cats);
    el.labels = Array.from({ length: n }, (_, i) => (typeof labels[i] === 'number' && isFinite(labels[i]) ? String(labels[i]) : S(labels[i], '', 80)));
    const num = (v) => (typeof v === 'number' && isFinite(v) && Math.abs(v) < 1e15 ? v : null);
    el.series = (raw.length ? raw : [{}]).map((s) => ({ name: S(s.name, '', 80), values: Array.from({ length: n }, (_, i) => num(Array.isArray(s.values) ? s.values[i] : null)) }));
    const num2 = (v) => (typeof v === 'number' && isFinite(v) && Math.abs(v) < 1e15 ? v : null);
    el.links = (Array.isArray(e.links) ? e.links : []).filter((l) => l && typeof l === 'object').slice(0, PZ.CHART_MAX.links)
      .map((l) => ({ from: S(l.from, '', 80), to: S(l.to, '', 80), value: num2(l.value) }));
    el.colors = (Array.isArray(e.colors) ? e.colors.slice(0, PZ.CHART_MAX.colors) : []).map((c) => C(c, ''));
    while (el.colors.length && !el.colors[el.colors.length - 1]) el.colors.pop();
    el.style = normStyle(e.style, theme, { size: 24, align: 'center' });
  }

  /** Elements of a slide or a group: valid ones only, groups with at least one element. */
  function normEls(list, theme, depth) {
    return (Array.isArray(list) ? list : []).map((e) => PZ.normalizeEl(e, theme, depth)).filter((e) => e && (e.type !== 'group' || e.els.length));
  }

  function normBg(b) {
    b = b && typeof b === 'object' ? b : {};
    const type = ['color', 'gradient', 'image'].includes(b.type) ? b.type : 'color';
    return {
      type, color: C(b.color, '#ffffff'), color2: C(b.color2, '#5b5bf0'), angle: N(b.angle, 135),
      radial: !!b.radial, src: S(b.src, '', 8000000), fit: FITS.has(b.fit) ? b.fit : 'cover',
      overlay: C(b.overlay, '#000000'), overlayOpacity: PZ.clamp(N(b.overlayOpacity, 0), 0, 1),
      page: !!b.page, // the picture of an imported PDF page: new slides do not copy it
    };
  }

  /** Text style presets: the defaults for this theme and height, with the valid values of raw on top. */
  function normTextStyles(raw, theme, h) {
    const out = PZ.defaultTextStyles(theme, h);
    raw = raw && typeof raw === 'object' ? raw : {};
    const B = (v, d) => (typeof v === 'boolean' ? v : d);
    for (const { id } of PZ.TEXT_STYLES) {
      const r = raw[id], d = out[id];
      if (!r || typeof r !== 'object') continue;
      out[id] = {
        font: typeof r.font === 'string' && /^[\w \-]{1,60}$/.test(r.font) ? r.font : d.font,
        size: PZ.clamp(N(r.size, d.size), 4, 1000), color: C(r.color, d.color),
        bold: B(r.bold, d.bold), italic: B(r.italic, d.italic), underline: B(r.underline, d.underline),
        lh: PZ.clamp(N(r.lh, d.lh), 0.5, 4), ls: PZ.clamp(N(r.ls, d.ls), -20, 100),
        tshadow: typeof r.tshadow === 'string' && PZ.SHADOWS[r.tshadow] ? r.tshadow : d.tshadow,
      };
    }
    return out;
  }

  /** Style positions: kept for known styles only, near the page. */
  function normStylePos(raw, w, h) {
    if (!raw || typeof raw !== 'object') return null;
    const out = {};
    for (const { id } of PZ.TEXT_STYLES) {
      const r = raw[id];
      if (!r || typeof r !== 'object' || !isFinite(r.x) || !isFinite(r.y) || !isFinite(r.w)) continue;
      out[id] = { x: PZ.clamp(+r.x, -w, 2 * w), y: PZ.clamp(+r.y, -h, 2 * h), w: PZ.clamp(+r.w, 1, 3 * w) };
    }
    return Object.keys(out).length ? out : null;
  }

  PZ.normalizeSlide = function (s, theme) {
    if (!s || typeof s !== 'object') return null;
    const t = s.transition && typeof s.transition === 'object' ? s.transition : {};
    return {
      id: id(s.id, 's'), bg: normBg(s.bg),
      transition: { effect: S(t.effect, 'fade', 60), duration: PZ.clamp(N(t.duration, 700), 0, 20000), easing: S(t.easing, '', 80) },
      auto: PZ.clamp(N(s.auto, 0), 0, 3600), hidden: !!s.hidden, notes: S(s.notes, '', 20000),
      els: normEls(s.els, theme, 0),
    };
  };

  PZ.normalizeDoc = function (raw) {
    if (!raw || typeof raw !== 'object') throw new Error(t('Not a presentation'));
    if (raw.v !== 1) throw new Error(t('Unsupported presentation version'));
    const th = raw.theme && typeof raw.theme === 'object' ? raw.theme : {};
    const dt = PZ.defaultTheme();
    const theme = { font: typeof th.font === 'string' && /^[\w \-]{1,60}$/.test(th.font) ? th.font : dt.font,
      color: C(th.color, dt.color), accent: C(th.accent, dt.accent), accent2: C(th.accent2, dt.accent2), bg: C(th.bg, dt.bg) };
    const doc = {
      v: 1, id: id(raw.id, 'd'), title: S(raw.title, '', 200) || t('Untitled presentation'),
      w: PZ.clamp(Math.round(N(raw.w, 1920)), 100, 8000), h: PZ.clamp(Math.round(N(raw.h, 1080)), 100, 8000), theme,
      slides: (Array.isArray(raw.slides) ? raw.slides : []).map((s) => PZ.normalizeSlide(s, theme)).filter(Boolean),
      effects: {}, assets: {}, created: N(raw.created, Date.now()), updated: N(raw.updated, Date.now()),
    };
    doc.textStyles = normTextStyles(raw.textStyles, theme, doc.h);
    const tsPos = normStylePos(raw.tsPos, doc.w, doc.h);
    if (tsPos) doc.tsPos = tsPos;
    PZ.eachEl(doc, (el) => { if (el.ts && PZ.textStyleModified(doc, el)) delete el.ts; }); // linked texts match their style
    const pw = S(raw.password, '', 128);
    if (pw) doc.password = pw; // asked before opening shared links and exported files (see codec.js)
    if (!doc.slides.length) doc.slides.push(PZ.newSlide(doc, 'blank'));
    if (raw.effects && typeof raw.effects === 'object') {
      for (const k of Object.keys(raw.effects)) {
        const fx = PZ.normalizeEffect ? PZ.normalizeEffect(raw.effects[k]) : null;
        if (fx) doc.effects[fx.id] = fx;
      }
    }
    if (raw.assets && typeof raw.assets === 'object') {
      for (const k of Object.keys(raw.assets)) {
        const v = raw.assets[k];
        if (/^[\w-]{1,40}$/.test(k) && typeof v === 'string' && /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(v)) doc.assets[k] = v;
      }
    }
    return doc;
  };

  /** Iterate over every element of every slide, the elements of groups included (fn(el, slide, group)). */
  PZ.eachEl = function (doc, fn) { doc.slides.forEach((s) => s.els.forEach((el) => walk(el, (e, g) => fn(e, s, g || null)))); };

  /** Deep copy of a slide or element with fresh ids (the elements of groups too). */
  PZ.reId = function (obj) {
    const c = PZ.clone(obj);
    const fresh = (e) => walk(e, (x) => { x.id = PZ.uid('e'); });
    if (c.bg) { c.id = PZ.uid('s'); c.els.forEach(fresh); } else fresh(c);
    return c;
  };
})(window.PZ = window.PZ || {});
