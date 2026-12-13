/* Ajuste do currículo preservando o layout do arquivo original.
 *
 * PDF: lê os blocos de texto com pdf.js, remove do content stream só o texto
 * dos blocos alterados, redesenha o texto novo no mesmo lugar e desloca as
 * faixas da página abaixo de um bloco que cresceu. Gráficos, ícones, cores e
 * o texto não alterado continuam sendo os do arquivo original.
 * DOCX: troca o texto dos parágrafos no XML, mantendo estilos e numeração.
 *
 * Depende de window.pdfjsLib, window.PDFLib e window.JSZip (carregados sob demanda).
 */
(() => {
'use strict';
const S = 2;               // escala de renderização usada para amostrar pixels
const EPS = 0.5;           // altura (pt) da faixa de fundo esticada

/* ---------------- utilidades ---------------- */
const mul = (a, b) => [a[0]*b[0]+a[1]*b[2], a[0]*b[1]+a[1]*b[3], a[2]*b[0]+a[3]*b[2], a[2]*b[1]+a[3]*b[3], a[4]*b[0]+a[5]*b[2]+b[4], a[4]*b[1]+a[5]*b[3]+b[5]];
const I = [1,0,0,1,0,0];
const num = t => t && t.t === 'num' ? t.v : 0;
const fmt = n => (Math.round(n*1000)/1000).toString();
const toBytes = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
const toLatin1 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i+8192)); return s; };
const STRONG = /^[•●▪◦‣■□◆◇➢➤►▸✓✔➔→]$/, WEAK = /^[·∙\-–—*]$/, PUA = /^[\ue000-\uf8ff]$/;

/* ---------------- content stream: tokenização ---------------- */
function tokenize(s) {
  const ops = []; const n = s.length; let i = 0, a = [], st = -1;
  const ws = c => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  const isDelim = ch => '()<>[]{}/%'.includes(ch);
  const skipStr = j => { let d = 0; for (; j < n; j++) { const c = s[j]; if (c === '\\') { j++; continue; } if (c === '(') d++; else if (c === ')' && --d === 0) return j + 1; } return n; };
  const skipHex = j => { const e = s.indexOf('>', j); return e < 0 ? n : e + 1; };
  const skipDict = j => { let d = 0; while (j < n) { if (s[j] === '(') { j = skipStr(j); continue; } if (s[j] === '<' && s[j+1] === '<') { d++; j += 2; continue; } if (s[j] === '>' && s[j+1] === '>') { d--; j += 2; if (d === 0) return j; continue; } j++; } return n; };
  const skipArr = j => { let d = 0; while (j < n) { const c = s[j]; if (c === '(') { j = skipStr(j); continue; } if (c === '<' && s[j+1] === '<') { j = skipDict(j); continue; } if (c === '<') { j = skipHex(j); continue; } if (c === '[') d++; else if (c === ']' && --d === 0) return j + 1; j++; } return n; };
  while (i < n) {
    const c = s.charCodeAt(i), ch = s[i];
    if (ws(c)) { i++; continue; }
    if (ch === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (st < 0) st = i;
    if (ch === '(') { const e = skipStr(i); a.push({ t: 'str', raw: s.slice(i, e) }); i = e; continue; }
    if (ch === '<' && s[i+1] === '<') { const e = skipDict(i); a.push({ t: 'dict', raw: s.slice(i, e) }); i = e; continue; }
    if (ch === '<') { const e = skipHex(i); a.push({ t: 'hex', raw: s.slice(i, e) }); i = e; continue; }
    if (ch === '[') { const e = skipArr(i); a.push({ t: 'arr', raw: s.slice(i, e) }); i = e; continue; }
    if (ch === '/') { let j = i + 1; while (j < n && !ws(s.charCodeAt(j)) && !isDelim(s[j])) j++; a.push({ t: 'name', v: s.slice(i+1, j) }); i = j; continue; }
    if (/[0-9+\-.]/.test(ch)) { let j = i + 1; while (j < n && /[0-9.eE+\-]/.test(s[j])) j++; a.push({ t: 'num', v: parseFloat(s.slice(i, j)) }); i = j; continue; }
    let j = i; while (j < n && !ws(s.charCodeAt(j)) && !isDelim(s[j])) j++;
    if (j === i) { i++; continue; }            // delimitador solto (']' ou '}' perdidos)
    const op = s.slice(i, j); i = j;
    if (op === 'true' || op === 'false' || op === 'null') { a.push({ t: 'kw', v: op }); continue; }
    if (op === 'BI') {                          // imagem inline: pula até EI
      let e = s.indexOf('ID', i); e = e < 0 ? n : e + 3;
      for (;;) { e = s.indexOf('EI', e); if (e < 0) { e = n; break; } if (ws(s.charCodeAt(e-1)) && (e + 2 >= n || ws(s.charCodeAt(e+2)))) { e += 2; break; } e += 2; }
      ops.push({ op: 'BI', a: [], s: st, e }); i = e; a = []; st = -1; continue;
    }
    ops.push({ op, a, s: st, e: i }); a = []; st = -1;
  }
  return ops;
}

/* posição (espaço do usuário) de cada operador que mostra texto */
function locateText(ops) {
  let ctm = I, stack = [], tm = I, tlm = I, TL = 0, fs = 0, inText = false;
  const td = (tx, ty) => { tlm = mul([1,0,0,1,tx,ty], tlm); tm = tlm; };
  for (const o of ops) {
    const a = o.a;
    switch (o.op) {
      case 'q': stack.push(ctm); break;
      case 'Q': ctm = stack.pop() || ctm; break;
      case 'cm': if (a.length >= 6) ctm = mul(a.slice(-6).map(num), ctm); break;
      case 'BT': tm = tlm = I; inText = true; break;
      case 'ET': inText = false; break;
      case 'Tf': fs = num(a[a.length-1]); break;
      case 'TL': TL = num(a[0]); break;
      case 'Tm': tm = tlm = a.slice(-6).map(num); break;
      case 'Td': td(num(a[0]), num(a[1])); break;
      case 'TD': TL = -num(a[1]); td(num(a[0]), num(a[1])); break;
      case 'T*': td(0, -TL); break;
      case "'": case '"': td(0, -TL); /* fallthrough */
      case 'Tj': case 'TJ': {
        const m = mul(tm, ctm);
        o.show = { x: m[4], y: m[5], size: Math.abs(fs * Math.hypot(m[2], m[3])) || fs };
        break;
      }
    }
  }
  return ops;
}

/* reescreve o stream mantendo só o texto aprovado por keepText */
function filterStream(src, ops, keepText) {
  let out = '', last = 0;
  for (const o of ops) {
    if (!o.show || keepText(o.show)) continue;
    out += src.slice(last, o.s);
    if (o.op === "'") out += ' T* ';
    else if (o.op === '"') out += ` ${fmt(num(o.a[0]))} Tw ${fmt(num(o.a[1]))} Tc T* `;
    else out += ' ';
    last = o.e;
  }
  return out + src.slice(last);
}

/* ---------------- leitura do PDF ---------------- */
async function pageCanvas(page) {
  const vp = page.getViewport({ scale: S });
  const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return { cv, img: ctx.getImageData(0, 0, cv.width, cv.height) };
}

function fontInfo(page, styles, fontName) {
  let f = null; try { if (page.commonObjs.has(fontName)) f = page.commonObjs.get(fontName); } catch (e) {}
  const fname = (f && f.name || '').replace(/^[A-Z]{6}\+/, '');
  const name = fname || (styles[fontName] && styles[fontName].fontFamily || '');
  const bold = !!(f && (f.bold || f.black)) || /bold|black|heavy|semibold|demi|extrabold|\bsb\b/i.test(name);
  const italic = !!(f && f.italic) || /italic|oblique/i.test(name);
  const fam = /mono|courier|consol|menlo/i.test(name) || (f && f.isMonospace) ? 'mono'
    : (f && f.isSerifFont) || /serif(?!-?sans)|times|tinos|georgia|garamond|amiri|merriweather|cambria|caladea|liberation ?serif|dejavu ?serif|source ?serif|plex ?serif|gelasio|constantia|baskerville|didot|bodoni|century|bookman|goudy|sabon|book|playfair|lora|libre ?baskerville|crimson|pt ?serif|noto ?serif|roboto ?slab|bitter|charter|minion|palatino/i.test(name) && !/sans/i.test(name) ? 'serif' : 'sans';
  return { bold, italic, fam, raw: (f && f.name) || fontName };
}

async function analyzePdf(bytes) {
  const pdf = await window.pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false, disableFontFace: true }).promise;
  const pages = []; let bid = 0;
  for (let pn = 1; pn <= pdf.numPages; pn++) {
    const page = await pdf.getPage(pn);
    const [x0v, y0v, x1v, y1v] = page.view; const W = x1v - x0v, H = y1v - y0v;
    const { cv, img } = await pageCanvas(page);
    const tc = await page.getTextContent();
    const items = [];
    for (const it of tc.items) {
      if (typeof it.str !== 'string' || !it.str.length) continue;
      const t = it.transform, size = Math.hypot(t[2], t[3]) || Math.abs(t[3]) || 10;
      if (Math.abs(t[1]) > 0.01 || Math.abs(t[2]) > 0.01) continue; // texto girado: fica como está
      const fi = fontInfo(page, tc.styles, it.fontName);
      items.push({ str: it.str, x: t[4], y: t[5], w: it.width, size, ...fi });
    }
    const annots = (await page.getAnnotations()).filter(a => a.url).map(a => ({ url: a.url, rect: a.rect }));
    pages.push(buildModel({ pn: pn - 1, W, H, ox: x0v, oy: y0v, items, img, cv, annots, nextId: () => 'b' + (bid++) }));
  }
  return { kind: 'pdf', pages, blocks: pages.flatMap(p => p.blocks) };
}

/* pixels */
function pix(P, x, y) { const px = Math.round((x - P.ox) * S), py = Math.round((P.H - (y - P.oy)) * S); const { width, height, data } = P.img; const cx = Math.max(0, Math.min(width-1, px)), cy = Math.max(0, Math.min(height-1, py)); const k = (cy*width + cx) * 4; return [data[k], data[k+1], data[k+2]]; }
function rowUniform(P, y, x0 = P.ox, x1 = P.ox + P.W) {
  const { width, height, data } = P.img; const r = Math.round((P.H - (y - P.oy)) * S);
  if (r < 3 || r > height - 4) return true;
  const a = Math.max(0, Math.floor((x0 - P.ox) * S)), b = Math.min(width - 1, Math.ceil((x1 - P.ox) * S));
  let worst = 0;
  for (let c = a; c <= b; c += 2) for (const d of [-2, -1, 1, 2]) {
    const k1 = (r*width + c) * 4, k2 = ((r+d)*width + c) * 4;
    const df = Math.abs(data[k1]-data[k2]) + Math.abs(data[k1+1]-data[k2+1]) + Math.abs(data[k1+2]-data[k2+2]);
    if (df > worst) worst = df;
  }
  return worst < 24;
}
function inkColor(P, b) {
  const { width, data } = P.img;
  const x0 = Math.floor((b.x0 - P.ox) * S), x1 = Math.ceil((b.x1 - P.ox) * S), y0 = Math.floor((P.H - (b.top - P.oy)) * S), y1 = Math.ceil((P.H - (b.bottom - P.oy)) * S);
  const bg = pix(P, b.x0 - 1, b.bottom + 0.5); const px = []; let max = 0;
  for (let y = Math.max(0, y0); y < y1; y += 1) for (let x = Math.max(0, x0); x < x1; x += 1) {
    const k = (y*width + x) * 4; const c = [data[k], data[k+1], data[k+2]];
    const d = Math.abs(c[0]-bg[0]) + Math.abs(c[1]-bg[1]) + Math.abs(c[2]-bg[2]); if (d > max) max = d; px.push([d, c]);
  }
  const sel = px.filter(p => p[0] >= max * 0.8); if (!sel.length) return [0, 0, 0];
  const avg = [0, 1, 2].map(i => sel.reduce((s, p) => s + p[1][i], 0) / sel.length / 255);
  return avg;
}

function buildModel(P) {
  const it = P.items.sort((a, b) => b.y - a.y || a.x - b.x);
  /* linhas → células (trechos contíguos na mesma linha de base) */
  const cells = [];
  for (const t of it) {
    const blank = !t.str.trim();
    let c = cells.find(c => Math.abs(c.y - t.y) < c.size * 0.3 && (blank || Math.abs(t.size - c.size) < 1) && t.x > c.x0 && t.x >= c.x1 - c.size * 0.6 && t.x - c.x1 < Math.max(c.size * 1.6, 9));
    if (!c) { if (blank) continue; c = { y: t.y, x0: t.x, x1: t.x + t.w, size: t.size, items: [] }; cells.push(c); }
    c.items.push(t); if (!blank) c.x1 = Math.max(c.x1, t.x + t.w);
  }
  for (const c of cells) {
    c.items.sort((a, b) => a.x - b.x);
    const by = k => { const m = {}; for (const t of c.items) { const v = k(t); m[v] = (m[v] || 0) + t.str.trim().length; } return Object.entries(m).sort((a, b) => b[1] - a[1])[0][0]; };
    c.size = +by(t => t.size.toFixed(1)); c.bold = by(t => t.bold) === 'true'; c.italic = by(t => t.italic) === 'true'; c.fam = by(t => t.fam);
    c.items.forEach((t, k) => { const p = c.items[k-1]; t.pre = !!p && t.x - (p.x + p.w) > c.size * 0.12 && !/\s$/.test(p.str) && !/^\s/.test(t.str) ? ' ' : ''; });
    c.text = c.items.map(t => t.pre + t.str).join('');
    const first = c.items.find(t => t.str.trim()), ft = first ? first.str.trim() : '';
    const sym = first && /symbol|wingding|dingbat/i.test(first.raw || '');
    const ch1 = ft.length === 1 ? ft : (/^\S\s/.test(first ? first.str.trimStart() : '') ? ft[0] : '');
    c.bullet = !!ch1 && (STRONG.test(ch1) || PUA.test(ch1) || (sym && ft.length === 1));
    c.weak = !c.bullet && !!ch1 && WEAK.test(ch1) ? ch1 : null;
    const setIndent = () => { const nx = c.items[c.items.indexOf(first) + 1]; c.indent = ft.length === 1 && nx ? nx.x + (nx.str.match(/^\s*/)[0].length ? c.size * 0.25 : 0) : c.x0 + c.size * 0.9; };
    if (c.bullet || c.weak) setIndent();
    c.top = c.y + c.size * 0.9; c.bottom = c.y - c.size * 0.28;
  }
  cells.sort((a, b) => b.y - a.y || a.x0 - b.x0);
  /* blocos: células alinhadas à esquerda, mesmo estilo e espaçamento regular */
  const blocks = [];
  for (const c of cells) {
    if (!c.text.trim()) continue;
    const b = blocks.find(b => {
      const l = b.cells[b.cells.length - 1];
      const aligned = Math.abs(c.x0 - b.x0) < 2 || (b.indent != null && Math.abs(c.x0 - b.indent) < 2.5 && !c.bullet);
      const gap = l.y - c.y;
      return aligned && Math.abs(c.size - b.size) < 0.6 && c.bold === b.bold && c.italic === b.italic && gap > c.size * 0.6 && gap < c.size * 1.75 && (b.gap == null || Math.abs(gap - b.gap) < c.size * 0.35);
    });
    if (b) { if (c.weak && b.cells[0].weak === c.weak) c.bullet = true; b.gap = b.gap ?? (b.cells[b.cells.length - 1].y - c.y); b.cells.push(c); if (c.bullet) { b.bullets = true; b.indent = b.indent ?? c.indent; } }
    else { if (c.weak) c.bullet = true; blocks.push({ id: P.nextId(), page: P.pn, x0: c.x0, size: c.size, bold: c.bold, italic: c.italic, fam: c.fam, cells: [c], gap: null, bullets: c.bullet, indent: c.bullet ? c.indent : null }); }
  }
  const top = P.oy + P.H, bot = P.oy;
  const tree = xyCut(P, { x0: P.ox, x1: P.ox + P.W, top, bottom: bot }, cells, []);
  const colOf = b => column(tree, { cells: [b.cells[0]] }).rect;
  const textRight = (R, x1) => Math.max(x1, ...cells.filter(c => c.x0 >= R.x0 - 0.5 && c.x1 <= R.x1 + 0.5).map(c => c.x1));
  /* quebra parágrafos de lista sem marcador de texto (marcador desenhado) em blocos próprios */
  for (let k = 0; k < blocks.length; k++) {
    const b = blocks[k]; if (b.bullets || b.cells.length < 2) continue;
    const mx = textRight(colOf(b), Math.max(...b.cells.map(c => c.x1)));
    for (let i = 1; i < b.cells.length; i++) {
      const pv = b.cells[i-1], cu = b.cells[i];
      const room = mx - pv.x1, width = mx - b.x0;
      const ends = /[.:;!?]$/.test(pv.text.trim()), upper = /^[A-ZÀ-Ý0-9]/.test(cu.text.trim());
      if ((ends && upper && room > Math.max(b.size * 3, width * 0.12)) || (room > width * 0.4 && (ends || upper))) {
        const nb = { ...b, id: P.nextId(), cells: b.cells.slice(i) }; b.cells = b.cells.slice(0, i);
        blocks.splice(k + 1, 0, nb); break;
      }
    }
  }
  /* geometria, texto com **negrito** */
  for (const b of blocks) {
    b.x1 = Math.max(...b.cells.map(c => c.x1)); b.top = Math.max(...b.cells.map(c => c.top)); b.bottom = Math.min(...b.cells.map(c => c.bottom));
    b.firstY = b.cells[0].y; b.lh = b.gap || b.size * 1.25; b.lines = b.cells.length;
    const paras = [];
    for (const c of b.cells) {
      let line = ''; let open = false;
      for (const t of c.items) {
        const bold = t.bold && !b.bold; let s = t.pre + t.str;
        if (bold && !open && s.trim()) { line += '**'; open = true; } else if (!bold && open && s.trim()) { line = line.replace(/\s*$/, m => '**' + m); open = false; }
        line += s;
      }
      if (open) line += '**';
      line = line.replace(/\s+/g, ' ').trim();
      if (c.bullet) line = '• ' + line.replace(/^(\*\*)?\S\s*/, '$1').trim();
      if (!paras.length || c.bullet) paras.push(line);
      else { const p = paras[paras.length - 1]; paras[paras.length - 1] = /[-‐]$/.test(p) && !/\s[-‐]$/.test(p) ? p.slice(0, -1) + line : p + ' ' + line; }
    }
    b.text = paras.join('\n').replace(/\*\*\s*\*\*/g, ' ');
    b.color = inkColor(P, b);
    if (!b.bullets) {
      /* marcador desenhado: mancha pequena à esquerda da primeira linha */
      const df = (a, c) => Math.abs(a[0]-c[0]) + Math.abs(a[1]-c[1]) + Math.abs(a[2]-c[2]);
      let lo = Infinity, hi = -Infinity, ylo = Infinity, yhi = -Infinity;
      for (let x = b.x0 - 1.2; x > b.x0 - b.size * 2.4; x -= 0.5) for (let y = b.firstY - b.size * 0.3; y <= b.firstY + b.size * 1.0; y += 0.5) {
        if (df(pix(P, x, y), pix(P, b.x0 - 0.6, y)) > 120) { lo = Math.min(lo, x); hi = Math.max(hi, x); ylo = Math.min(ylo, y); yhi = Math.max(yhi, y); }
      }
      const clear = !cells.some(c => !b.cells.includes(c) && c.x1 > b.x0 - b.size * 2.4 && c.x0 < b.x0 && Math.abs(c.y - b.firstY) < b.size);
      if (hi > lo - 1 && hi - lo <= b.size * 0.55 && yhi - ylo <= b.size * 0.55 && clear) { b.gmarker = true; b.markerX = lo - 0.3; }
    }
    const ov = a => Math.max(0, Math.min(a.rect[2], b.x1) - Math.max(a.rect[0], b.x0)) * Math.max(0, Math.min(a.rect[3], b.top) - Math.max(a.rect[1], b.bottom));
    const ln = P.annots.filter(a => { const cy = (a.rect[1] + a.rect[3]) / 2; return cy > b.bottom && cy < b.top && ov(a) > 0; }).sort((a, c) => ov(c) - ov(a))[0];
    if (ln) b.link = ln.url;
  }
  const M = { ...P, cells, blocks };
  /* margens e faixa de fundo */
  const lowest = cells.length ? Math.min(...cells.map(c => c.bottom)) : bot, highest = cells.length ? Math.max(...cells.map(c => c.top)) : top;
  let band = null; for (let y = lowest - 2; y > bot + 1 && band == null; y -= 0.5) if (rowUniform(P, y)) band = y;
  Object.assign(M, { lowest, topMargin: top - highest, band: band ?? bot + 1 });
  /* largura disponível de cada bloco: a coluna em que ele está */
  for (const b of blocks) {
    const R = colOf(b);
    const obst = cells.filter(c => !b.cells.includes(c) && c.x0 > b.x0 + 2 && c.top > b.bottom && c.bottom < b.top + b.size * 0.3);
    b.bound = Math.max(b.x1, Math.min(R.x1 - 2, textRight(R, b.x1), ...obst.map(c => c.x0 - Math.max(6, b.size * 0.6))));
    const leaf = leafOf(tree, b);
    b.locked = !!leaf && leaf.cells.some(c => !b.cells.includes(c) && c.top < b.bottom + 0.5 && c.x1 > b.x0 && c.x0 < b.bound);
  }
  /* seções: títulos de seção (maiores que o corpo ou em caixa alta) e subtítulos (negrito no tamanho do corpo) */
  const sizes = {}; for (const c of cells) { const k = c.size.toFixed(1); sizes[k] = (sizes[k] || 0) + c.text.length; }
  const body = +Object.entries(sizes).sort((a, b) => b[1] - a[1])[0][0];
  const raw = b => b.text.replace(/\*\*/g, '').trim();
  const headingLike = b => b.lines === 1 && raw(b).length <= 45 && !/[.;!?,]$/.test(raw(b)) && !/@|\d{4}|https?:|www\./.test(raw(b)) && !b.bullets;
  const isUpper = b => { const t = raw(b); return /[A-ZÀ-Ý]/.test(t) && t === t.toUpperCase() && t.length > 3; };
  const sig = b => b.size.toFixed(1) + (b.bold ? 'b' : '') + (b.italic ? 'i' : '') + (isUpper(b) ? 'u' : '');
  const hl = blocks.filter(headingLike), count = {}; hl.forEach(b => { count[sig(b)] = (count[sig(b)] || 0) + 1; });
  /* título de seção: tamanho maior que o corpo e repetido; sem isso, caixa alta repetida */
  const big = hl.filter(b => b.size > body + 0.4 && count[sig(b)] >= 2);
  const lv1 = big.length ? big : hl.filter(b => isUpper(b) && count[sig(b)] >= 2 && !b.italic);
  for (const b of blocks) b.level = lv1.includes(b) ? 1 : (headingLike(b) && b.bold && !lv1.length) || (headingLike(b) && b.bold && b.size <= body + 0.4) ? 2 : 0;
  const above = (h, b) => h !== b && (h.firstY > b.firstY + 0.5);
  for (const b of blocks) {
    const R = colOf(b);
    const pick = (lv, floor) => {
      const ok = h => h.level === lv && above(h, b) && h.x0 <= b.x0 + 3 && (floor == null || h.firstY < floor.firstY);
      const inCol = blocks.filter(h => ok(h) && h.x0 >= R.x0 - 1).sort((a, c) => a.firstY - c.firstY)[0];
      return inCol || blocks.filter(h => ok(h) && h.bound >= b.x0).sort((a, c) => a.firstY - c.firstY)[0] || null;
    };
    const top = pick(1, null), sub = b.level === 2 ? null : pick(2, null);
    b.secao = top ? raw(top) : (P.pn === 0 ? 'Cabeçalho' : '');
    if (sub && (!top || sub.firstY < top.firstY)) b.subsecao = raw(sub);
    if (b.level === 1) { b.secao = raw(b); b.titulo = true; delete b.subsecao; }
  }
  return M;
}

/* corte XY: colunas (calhas verticais) e faixas (vãos horizontais), sem cortar gráficos */
function colUniform(P, x, y0, y1) {
  const { width, height, data } = P.img; const c = Math.round((x - P.ox) * S); if (c < 1 || c > width - 2) return true;
  const r0 = Math.max(0, Math.floor((P.H - (y1 - P.oy)) * S)), r1 = Math.min(height - 1, Math.ceil((P.H - (y0 - P.oy)) * S));
  const k0 = (r0 * width + c) * 4; const ref = [data[k0], data[k0+1], data[k0+2]];
  for (let r = r0; r <= r1; r++) { const k = (r * width + c) * 4; if (Math.abs(data[k]-ref[0]) + Math.abs(data[k+1]-ref[1]) + Math.abs(data[k+2]-ref[2]) > 30) return false; }
  return true;
}
function xyCut(P, rect, cells, protect, depth = 0) {
  const node = { rect, cells, type: 'leaf' };
  if (!cells.length || depth > 14) return node;
  const prot = protect.filter(b => b.x0 < rect.x1 && b.bound > rect.x0 && b.bottom < rect.top && b.top > rect.bottom);
  /* coluna */
  const xs = [...cells.map(c => [c.x0, c.x1]), ...prot.map(b => [b.x0, b.bound])].sort((a, b) => a[0] - b[0]);
  const gaps = []; let end = xs[0][1];
  for (const [a, b] of xs.slice(1)) { if (a - end >= 4) gaps.push([end, a]); end = Math.max(end, b); }
  gaps.sort((g, h) => (h[1] - h[0]) - (g[1] - g[0]));
  for (const [a, b] of gaps) {
    let cx = null; const mid = (a + b) / 2;
    for (let d = 0; d <= (b - a) / 2 - 0.5 && cx == null; d += 0.5) for (const x of [mid - d, mid + d]) if (colUniform(P, x, rect.bottom, rect.top)) { cx = x; break; }
    if (cx == null) continue;
    node.type = 'cols'; node.cut = cx;
    node.children = [xyCut(P, { ...rect, x1: cx }, cells.filter(c => c.x1 <= cx), protect, depth + 1), xyCut(P, { ...rect, x0: cx }, cells.filter(c => c.x0 >= cx), protect, depth + 1)];
    return node;
  }
  /* faixas */
  const iv = [...cells.map(c => [c.bottom, c.top]), ...prot.map(b => [b.bottom, b.top])].sort((a, b) => b[1] - a[1]);
  const merged = [];
  for (const v of iv) { const m = merged[merged.length - 1]; if (m && v[1] >= m[0] - 0.3) m[0] = Math.min(m[0], v[0]); else merged.push([v[0], v[1]]); }
  const cuts = [];
  for (let k = 0; k < merged.length - 1; k++) {
    const hi = merged[k][0], lo = merged[k+1][1]; if (hi - lo < 0.6) continue;
    const mid = (hi + lo) / 2; let best = null;
    for (let d = 0; d <= (hi - lo) / 2 && best == null; d += 0.25) for (const y of [mid - d, mid + d]) if (y > lo + 0.2 && y < hi - 0.2 && rowUniform(P, y, rect.x0, rect.x1)) { best = y; break; }
    cuts.push(best ?? mid);
  }
  if (!cuts.length) return node;
  const edges = [rect.top, ...cuts, rect.bottom];
  node.type = 'rows';
  node.children = edges.slice(0, -1).map((t, k) => { const r = { ...rect, top: t, bottom: edges[k+1] }; return xyCut(P, r, cells.filter(c => c.y < r.top && c.y >= r.bottom), protect, depth + 1); });
  return node;
}
const has = (node, b) => b.cells.every(c => node.cells.includes(c));
function deepest(node, b) { if (node.children) for (const ch of node.children) if (has(ch, b)) return deepest(ch, b); return node; }
function column(node, b, col = node) { if (node.children) for (const ch of node.children) if (has(ch, b)) return column(ch, b, node.type === 'cols' ? ch : col); return col; }
function leafOf(node, b) { const n = deepest(node, b); return n.type === 'leaf' ? n : null; }

/* ---------------- fontes padrão e quebra de linha ---------------- */
const FONTS = { serif: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'], sans: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'], mono: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'] };
const REPL = { '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '✓': '', '✔': '', ' ': ' ', ' ': ' ', '​': '', '−': '-', '‐': '-', '‑': '-', '″': '"', '′': "'" };
function fontSet(doc) {
  const cache = {};
  const get = async (fam, bold, italic) => { const k = FONTS[fam][(bold ? 1 : 0) + (italic ? 2 : 0)]; if (!cache[k]) cache[k] = await doc.embedFont(window.PDFLib.StandardFonts[k]); return cache[k]; };
  return get;
}
function safeText(font, s) {
  let out = ''; for (const ch of s) { const r = /\s/.test(ch) ? ' ' : (REPL[ch] ?? ch); try { font.encodeText(r); out += r; } catch (e) { try { const n = r.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); font.encodeText(n); out += n; } catch (e2) { out += ''; } } }
  return out;
}
function runsOf(text) { const out = []; text.split(/(\*\*[^*]+\*\*)/).forEach(p => { if (!p) return; if (/^\*\*[^*]+\*\*$/.test(p)) out.push({ t: p.slice(2, -2), b: true }); else out.push({ t: p, b: false }); }); return out; }
async function layoutBlock(b, text, getFont, scale = 1) {
  const size = b.size * scale, F = await getFont(b.fam, b.bold, b.italic), FB = await getFont(b.fam, true, b.italic);
  const paras = text.replace(/\r/g, '').split('\n').map(s => s.trim()).filter(Boolean);
  const lines = [];
  for (const p0 of paras) {
    let p = p0, bullet = null;
    const m = /^([•●▪◦‣·∙■◆➢➤►▸\-–*])\s+/.exec(p);
    if (m && (b.bullets || b.gmarker || m[1] === '•')) { bullet = '•'; p = p.slice(m[0].length); }
    else if (b.gmarker && lines.length) bullet = '•';
    if (b.gmarker && !lines.length) bullet = null;
    const startX = b.gmarker ? b.x0 : bullet ? (b.indent ?? b.x0 + size) : b.x0, width = b.bound - startX;
    const toks = [];
    for (const r of runsOf(p)) { const f = r.b ? FB : F; for (const w of safeText(f, r.t).split(/(\s+)/)) if (w) toks.push({ t: w, f, b: r.b, sp: /^\s+$/.test(w) }); }
    let cur = [], wsum = 0, first = true;
    const flush = () => { while (cur.length && cur[cur.length-1].sp) cur.pop(); lines.push({ x: startX, bullet: first ? bullet : null, segs: cur }); cur = []; wsum = 0; first = false; };
    for (const t of toks) {
      const w = t.f.widthOfTextAtSize(t.sp ? ' ' : t.t, size);
      if (t.sp) { if (cur.length) { cur.push({ ...t, t: ' ', w }); wsum += w; } continue; }
      if (wsum + w > width + 0.5 && cur.length) flush();
      cur.push({ ...t, w }); wsum += w;
    }
    if (cur.length || first) flush();
  }
  return { lines, size, F, lh: b.lh * scale };
}
function charsPerLine(b) { const avg = b.size * (b.fam === 'mono' ? 0.6 : b.fam === 'serif' ? 0.47 : 0.5); return Math.max(8, Math.floor((b.bound - (b.bullets ? (b.indent ?? b.x0) : b.x0)) / avg)); }

/* ---------------- montagem do PDF ajustado ---------------- */
async function buildPdf(srcBytes, model, edits, opts = {}) {
  const L = window.PDFLib;
  const src = await L.PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const out = await L.PDFDocument.create();
  const getFont = fontSet(out);
  const report = { overflowPages: 0, overflow: 0, shrunk: [], grown: [] };
  for (const P of model.pages) {
    const sp = src.getPages()[P.pn];
    const refs = (() => { const c = sp.node.get(L.PDFName.of('Contents')); if (!c) return []; return c instanceof L.PDFArray ? c.asArray() : [c]; })();
    let content = ''; for (const r of refs) { const st = src.context.lookup(r); content += toLatin1(st instanceof L.PDFRawStream ? L.decodePDFRawStream(st).decode() : st.getContents()) + '\n'; }
    const ops = locateText(tokenize(content));
    if (P.items.length && !ops.some(o => o.show)) throw new Error('Este PDF guarda o texto de um jeito que não dá para editar mantendo o layout. Envie o DOCX ou cole o texto.');
    const changed = P.blocks.filter(b => edits[b.id] != null && edits[b.id].trim() !== b.text.trim());
    const inBlock = (sh, b) => sh.y >= b.bottom - 0.5 && sh.y <= b.top && sh.x >= b.x0 - 1.5 && sh.x <= b.x1 + 0.5;
    const inChanged = sh => changed.some(b => inBlock(sh, b));
    /* texto novo de cada bloco e quanto ele cresce */
    const lay = {};
    const scaleAll = opts.scale || 1;
    for (const b of changed) {
      let Lb = await layoutBlock(b, edits[b.id], getFont, scaleAll);
      if (b.locked && Lb.lines.length > b.lines) {
        for (let sc = scaleAll * 0.95; sc >= scaleAll * 0.8 && Lb.lines.length > b.lines; sc -= 0.03) Lb = await layoutBlock(b, edits[b.id], getFont, sc);
        report.shrunk.push(b.id);
      }
      Lb.delta = Lb.lines.length * Lb.lh - b.lines * b.lh;
      report.lines = report.lines || {}; report.lines[b.id] = Lb.lines.length;
      if (Lb.delta > 0.5) report.grown.push(b.id);
      lay[b.id] = Lb;
    }
    /* árvore de colunas e faixas, sem cortar os blocos alterados */
    const tree = xyCut(P, { x0: P.ox, x1: P.ox + P.W, top: P.oy + P.H, bottom: P.oy }, P.cells, changed);
    const mark = n => {
      const own = changed.filter(b => b.cells.every(c => n.cells.includes(c)));
      n.changed = own.length > 0;
      if (n.type === 'leaf') {
        n.blocks = own;
        if (!own.length) { n.g = 0; return; }
        const cb = Math.min(...n.cells.map(c => c.bottom));
        const others = n.cells.filter(c => !own.some(b => b.cells.includes(c)));
        n.g = cb - Math.min(others.length ? Math.min(...others.map(c => c.bottom)) : Infinity, ...own.map(b => b.bottom - lay[b.id].delta));
        return;
      }
      n.children.forEach(mark);
      n.g = n.type === 'rows' ? n.children.reduce((a, c) => a + c.g, 0) : Math.max(...n.children.map(c => c.g));
    };
    mark(tree);
    /* paginação: só quando a página é uma pilha de faixas */
    const topLimit = P.oy + P.H - P.topMargin, bottomLimit = Math.min(P.lowest, P.oy + P.topMargin);
    const contentTop = n => n.cells.length ? Math.max(...n.cells.map(c => c.top)) : n.rect.top;
    const contentBottom = n => n.cells.length ? Math.min(...n.cells.map(c => c.bottom)) : n.rect.bottom;
    const pagesOut = [[]];
    if (tree.type === 'rows') {
      /* posição de cada faixa no fluxo contínuo; quebra de página sem separar uma entrada (faixas coladas) */
      const kids = tree.children.map(ch => ({ node: ch, d0: 0, page: 0, off: 0 }));
      let d = 0; for (const k of kids) { k.d0 = d; d -= k.node.g; }
      const fTop = k => contentTop(k.node) + k.d0, fBot = k => contentBottom(k.node) + k.d0 - k.node.g;
      const firstSize = k => { const c = k.node.cells.slice().sort((a, b) => b.y - a.y)[0]; return c ? c.size : 10; };
      let page = 0, off = 0, start = 0;
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i]; k.page = page; k.off = off;
        if (!k.node.cells.length) continue;
        const hasBefore = kids.slice(start, i).some(x => x.node.cells.length);
        if (hasBefore && fBot(k) + off < bottomLimit - 0.5) {
          let j = i;
          for (;;) {
            let p = j - 1; while (p >= start && !kids[p].node.cells.length) p--;
            if (p < start) break;
            const gap = fBot(kids[p]) - fTop(kids[j]);
            if (gap >= firstSize(kids[j]) * 0.9) break;
            j = p;
          }
          if (!kids.slice(start, j).some(x => x.node.cells.length)) j = i;
          page++; off = topLimit - fTop(kids[j]); start = j;
          for (let m = j; m <= i; m++) { kids[m].page = page; kids[m].off = off; }
        }
      }
      for (const k of kids) { while (pagesOut.length <= k.page) pagesOut.push([]); pagesOut[k.page].push({ node: k.node, d: k.d0 + k.off }); }
    } else {
      pagesOut[0].push({ node: tree, d: 0 });
      const over = bottomLimit - (P.lowest - Math.max(0, tree.g));
      if (tree.g > 0 && over > 0.5) report.overflow = Math.max(report.overflow, over);
    }
    report.overflowPages += pagesOut.length - 1;
    const graphics = filterStream(content, ops, () => false);
    for (let pg = 0; pg < pagesOut.length; pg++) {
      const [np] = await out.copyPages(src, [P.pn]);
      np.node.normalize();
      const oldC = np.node.get(L.PDFName.of('Contents'));
      np.node.delete(L.PDFName.of('Annots')); np.node.delete(L.PDFName.of('StructParents'));
      const fontKey = {};
      const keyFor = async (fam, bold, italic) => { const f = await getFont(fam, bold, italic); const id = f.ref.toString(); if (!fontKey[id]) fontKey[id] = np.node.newFontDictionary('AjF', f.ref).asString(); return [fontKey[id], f]; };
      const { W, H, ox, oy } = P;
      const kk = H / EPS;
      let s = `q ${fmt(ox)} ${fmt(oy)} ${fmt(W)} ${fmt(H)} re W n 1 0 0 ${fmt(kk)} 0 ${fmt(oy - kk * (P.band - EPS / 2))} cm\n${graphics}\nQ\n`;
      const placed = [];
      const clip = (R, d) => {
        placed.push({ R, d });
        const keep = sh => sh.x >= R.x0 - 0.01 && sh.x < R.x1 && sh.y < R.top && sh.y >= R.bottom && !inChanged(sh);
        s += `q ${fmt(R.x0)} ${fmt(R.bottom + d)} ${fmt(R.x1 - R.x0)} ${fmt(R.top - R.bottom)} re W n 1 0 0 1 0 ${fmt(d)} cm\n${filterStream(content, ops, keep)}\nQ\n`;
      };
      const writeBlock = async (b, d) => {
        const Lb = lay[b.id]; let y = b.firstY + d; const col = b.color.map(fmt).join(' ');
        for (const ln of Lb.lines) {
          if (ln.bullet) { const [k, f] = await keyFor(b.fam, false, false); s += `BT ${k} ${fmt(Lb.size)} Tf ${col} rg 1 0 0 1 ${fmt(b.gmarker ? b.markerX : b.x0)} ${fmt(y)} Tm ${f.encodeText(safeText(f, '•')).toString()} Tj ET\n`; }
          let x = ln.x;
          for (const sg of ln.segs) {
            const [k, f] = await keyFor(b.fam, sg.b || b.bold, b.italic);
            s += `BT ${k} ${fmt(Lb.size)} Tf ${col} rg 1 0 0 1 ${fmt(x)} ${fmt(y)} Tm ${f.encodeText(sg.t).toString()} Tj ET\n`;
            x += sg.w;
          }
          y -= Lb.lh;
        }
      };
      const draw = async (n, d) => {
        if (!n.changed) return clip(n.rect, d);
        if (n.type === 'leaf') { clip(n.rect, d); for (const b of n.blocks) await writeBlock(b, d); return; }
        if (n.type === 'cols') { for (const c of n.children) await draw(c, d); return; }
        let group = null, dd = d;
        const flush = () => { if (group) clip(group, dd); group = null; };
        for (const c of n.children) {
          if (!c.changed) { group = group ? { ...group, bottom: c.rect.bottom } : { ...c.rect }; continue; }
          flush(); await draw(c, dd); dd -= c.g;
        }
        flush();
      };
      for (const e of pagesOut[pg]) await draw(e.node, e.d);
      np.node.set(L.PDFName.of('Contents'), out.context.register(out.context.flateStream(toBytes(s))));
      if (oldC) (oldC instanceof L.PDFArray ? oldC.asArray() : [oldC]).forEach(r => { try { out.context.delete(r); } catch (e) {} });
      /* links: acompanham o pedaço da página em que estão */
      const annots = [];
      for (const a of P.annots) {
        const cx = (a.rect[0] + a.rect[2]) / 2, cy = (a.rect[1] + a.rect[3]) / 2;
        const p = [...placed].reverse().find(p => cx >= p.R.x0 && cx <= p.R.x1 && cy <= p.R.top && cy >= p.R.bottom); if (!p) continue;
        annots.push(out.context.register(out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [a.rect[0], a.rect[1] + p.d, a.rect[2], a.rect[3] + p.d], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: L.PDFString.of(a.url) } })));
      }
      if (annots.length) np.node.set(L.PDFName.of('Annots'), out.context.obj(annots));
      out.addPage(np);
    }
  }
  out.setProducer('Check-up do Currículo'); out.setCreator('Check-up do Currículo');
  try { const t = src.getTitle(); if (t) out.setTitle(t); const a = src.getAuthor(); if (a) out.setAuthor(a); } catch (e) {}
  return { bytes: await out.save(), report };
}

/* ---------------- DOCX ---------------- */
const WNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
async function analyzeDocx(buf) {
  const zip = await window.JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const ps = [...doc.getElementsByTagNameNS(WNS, 'p')];
  const blocks = [];
  const inFallback = n => { for (let a = n.parentNode; a; a = a.parentNode) if (a.localName === 'Fallback') return true; return false; };
  ps.forEach((p, i) => {
    const runs = [...p.getElementsByTagNameNS(WNS, 'r')].filter(r => r.parentNode === p || r.parentNode.localName === 'hyperlink' || r.parentNode.localName === 'smartTag' || r.parentNode.localName === 'ins');
    let text = '', open = false;
    const blockBold = runs.length && runs.every(r => isBold(r) || !rText(r).trim());
    for (const r of runs) { const t = rText(r); if (!t) continue; const b = isBold(r) && !blockBold; if (b && !open && t.trim()) { text += '**'; open = true; } else if (!b && open && t.trim()) { text = text.replace(/\s*$/, m => '**' + m); open = false; } text += t; }
    if (open) text += '**';
    text = text.replace(/\s+/g, ' ').trim();
    if (!text || inFallback(p)) return;
    const special = p.getElementsByTagNameNS(WNS, 'hyperlink').length || p.getElementsByTagNameNS(WNS, 'fldSimple').length || p.getElementsByTagNameNS(WNS, 'instrText').length || p.getElementsByTagNameNS(WNS, 'drawing').length;
    const ps0 = p.getElementsByTagNameNS(WNS, 'pStyle')[0], sty = ps0 ? ps0.getAttributeNS(WNS, 'val') || ps0.getAttribute('w:val') || '' : '';
    const bullets = !!p.getElementsByTagNameNS(WNS, 'numPr').length || /list|bullet|lista|marcador|commarcador/i.test(sty);
    const short = text.replace(/\*\*/g, '').length <= 45 && !/[.;!?,]$/.test(text) && !/@|\d{4}/.test(text);
    const level = /^(title|t[íi]tulo)$/i.test(sty) ? 0 : /heading|t[íi]tulo|ttulo/i.test(sty) ? 1 : (short && blockBold && !bullets ? 2 : 0);
    blocks.push({ id: 'p' + i, idx: i, text: bullets ? '• ' + text : text, lines: Math.max(1, Math.ceil(text.length / 90)), locked: false, fixed: !!special, bullets, bold: blockBold, level, styleName: sty });
  });
  let top = null, sub = null;
  for (const b of blocks) {
    if (b.level === 1) { top = b.text; sub = null; b.secao = top; b.titulo = true; continue; }
    if (b.level === 2) { sub = b.text.replace(/\*\*/g, ''); b.secao = top || 'Cabeçalho'; continue; }
    b.secao = top || 'Cabeçalho'; if (sub) b.subsecao = sub;
  }
  return { kind: 'docx', blocks, zip, buf };
}
function rText(r) { let t = ''; for (const c of r.childNodes) { if (c.localName === 't') t += c.textContent; else if (c.localName === 'tab') t += '\t'; else if (c.localName === 'br') t += ' '; } return t; }
function isBold(r) { const pr = r.getElementsByTagNameNS(WNS, 'rPr')[0]; if (!pr) return false; const b = pr.getElementsByTagNameNS(WNS, 'b')[0]; return !!b && !/^(0|false)$/.test(b.getAttributeNS(WNS, 'val') || ''); }
async function buildDocx(model, edits) {
  const zip = await window.JSZip.loadAsync(model.buf);
  const xml = await zip.file('word/document.xml').async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const ps = [...doc.getElementsByTagNameNS(WNS, 'p')];
  const plain = p => [...p.getElementsByTagNameNS(WNS, 't')].map(t => t.textContent).join('').replace(/\s+/g, ' ').trim();
  const strip = t => t.replace(/\*\*/g, '').replace(/^•\s*/, '');
  const jobs = [];
  for (const b of model.blocks) {
    const nt = edits[b.id]; if (nt == null || nt === b.text || b.fixed) continue;
    if (ps[b.idx]) jobs.push([b, ps[b.idx], nt]);
    for (const q of ps) if (q !== ps[b.idx] && [...function* () { for (let a = q.parentNode; a; a = a.parentNode) yield a.localName; }()].includes('Fallback') && plain(q) === strip(b.text)) jobs.push([b, q, nt]);
  }
  for (const [b, p, nt] of jobs) {
    const runs = [...p.getElementsByTagNameNS(WNS, 'r')].filter(r => r.parentNode === p);
    const base = runs.find(r => rText(r).trim() && !isBold(r)) || runs.find(r => rText(r).trim()) || runs[0];
    const baseRPr = base && base.getElementsByTagNameNS(WNS, 'rPr')[0];
    const paras = nt.split('\n').map(s => s.replace(/^[•●▪◦‣·∙■◆➢➤►▸\-–*]\s+/, b.bullets ? '' : '$&').trim()).filter(Boolean);
    let anchor = p;
    paras.forEach((ptxt, k) => {
      const target = k === 0 ? p : p.cloneNode(true);
      if (k > 0) { anchor.parentNode.insertBefore(target, anchor.nextSibling); anchor = target; }
      [...target.childNodes].forEach(c => { if (c.localName !== 'pPr') target.removeChild(c); });
      for (const r of runsOf(ptxt)) {
        const rn = doc.createElementNS(WNS, 'w:r');
        if (baseRPr || r.b) {
          const pr = baseRPr ? baseRPr.cloneNode(true) : doc.createElementNS(WNS, 'w:rPr');
          [...pr.getElementsByTagNameNS(WNS, 'b'), ...pr.getElementsByTagNameNS(WNS, 'bCs')].forEach(x => x.parentNode.removeChild(x));
          if (r.b || b.bold) { const bb = doc.createElementNS(WNS, 'w:b'); pr.insertBefore(bb, pr.firstChild); }
          rn.appendChild(pr);
        }
        const t = doc.createElementNS(WNS, 'w:t'); t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); t.textContent = r.t; rn.appendChild(t);
        target.appendChild(rn);
      }
    });
  }
  zip.file('word/document.xml', new XMLSerializer().serializeToString(doc));
  return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), report: { overflowPages: 0, shrunk: [], grown: [] } };
}

/* ---------------- prévias ---------------- */
async function previews(bytes, max = 3, scale = 1.3) {
  const pdf = await window.pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false, disableFontFace: false, useSystemFonts: true }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(pdf.numPages, max); i++) { const pg = await pdf.getPage(i); const vp = pg.getViewport({ scale }); const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height; const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); await pg.render({ canvasContext: ctx, viewport: vp }).promise; out.push(cv.toDataURL('image/png')); }
  return { images: out, pages: pdf.numPages };
}

window.Ajuste = { analyzePdf, buildPdf, analyzeDocx, buildDocx, previews, charsPerLine, _tokenize: tokenize, _locate: locateText };
})();
