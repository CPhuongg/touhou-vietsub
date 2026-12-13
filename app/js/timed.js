// Lời có thời gian: đọc SRT / LRC / ASS (Aegisub), hoặc lời thường không có thời gian.
// Kết quả: { format, cues: [{ start, end, text }] } — thời gian tính bằng giây.

// SRT và WebVTT (VTT có thể bỏ phần giờ)
const SRT_TIME = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})/;
const LRC_TAG = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const ASS_LINE = /^Dialogue:\s*[^,]*,(\d+):(\d{2}):(\d{2})[.:](\d{1,3}),(\d+):(\d{2}):(\d{2})[.:](\d{1,3}),(.*)$/;

const frac = (s) => (s ? Number(s.padEnd(3, '0').slice(0, 3)) / 1000 : 0);
const hms = (h, m, s, f) => Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + frac(f);

/** Bỏ thẻ định dạng: <i>, <font …>, {\an8}, {\k20}… */
function clean(text) {
  return text
    .replace(/\{[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\\N/gi, '\n')
    .replace(/\\h/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

function parseSRT(text) {
  const cues = [];
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => SRT_TIME.test(l));
    if (i < 0) continue;
    const m = lines[i].match(SRT_TIME);
    const t = clean(lines.slice(i + 1).join('\n'));
    if (t) cues.push({ start: hms(m[1], m[2], m[3], m[4]), end: hms(m[5], m[6], m[7], m[8]), text: t });
  }
  return cues;
}

function parseLRC(text) {
  const cues = [];
  let offset = 0;
  for (const raw of text.split('\n')) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (off) {
      offset = Number(off[1]) / 1000;
      continue;
    }
    const times = [...raw.matchAll(LRC_TAG)];
    if (!times.length) continue;
    // Bỏ thẻ thời gian từng chữ kiểu <00:12.34> của LRC mở rộng
    const t = clean(raw.replace(LRC_TAG, '').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, ''));
    for (const m of times) cues.push({ start: Number(m[1]) * 60 + Number(m[2]) + frac(m[3]) - offset, end: null, text: t });
  }
  cues.sort((a, b) => a.start - b.start);
  // LRC không có giờ kết thúc: kết thúc = câu sau bắt đầu; dòng trống chỉ để ngắt câu
  for (let i = 0; i < cues.length; i++) cues[i].end = cues[i + 1] ? cues[i + 1].start : cues[i].start + 5;
  return cues.filter((c) => c.text);
}

function parseASS(text) {
  const cues = [];
  for (const raw of text.split('\n')) {
    const m = raw.trim().match(ASS_LINE);
    if (!m) continue;
    // Phần còn lại: Style, Name, MarginL, MarginR, MarginV, Effect, Text (Text có thể chứa dấu phẩy)
    const rest = m[9].split(',');
    const t = clean(rest.slice(6).join(','));
    if (t) cues.push({ start: hms(m[1], m[2], m[3], m[4]), end: hms(m[5], m[6], m[7], m[8]), text: t });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** Tự nhận dạng định dạng. */
export function parseTimed(input) {
  const text = String(input || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) return { format: '', cues: [] };
  if (/^\s*\[Script Info\]/im.test(text) || /^Dialogue:/m.test(text)) {
    const cues = parseASS(text);
    if (cues.length) return { format: 'ass', cues };
  }
  if (SRT_TIME.test(text)) {
    const cues = parseSRT(text);
    if (cues.length) return { format: /^WEBVTT/.test(text) ? 'vtt' : 'srt', cues };
  }
  if (/^\s*\[\d{1,3}:\d{2}/m.test(text)) {
    const cues = parseLRC(text);
    if (cues.length) return { format: 'lrc', cues };
  }
  // Lời thường: mỗi dòng 1 câu, dòng trống giữ làm ngắt đoạn
  const cues = [];
  let gap = false;
  for (const l of text.split('\n')) {
    if (!l.trim()) {
      gap = true;
      continue;
    }
    cues.push({ start: null, end: null, text: l.trim(), gapBefore: gap && cues.length > 0 });
    gap = false;
  }
  return { format: 'plain', cues };
}

export const FORMAT_LABEL = { srt: 'SRT', vtt: 'WebVTT', lrc: 'LRC', ass: 'ASS', plain: 'Lời thường (không có thời gian)' };

export function fmtTime(sec) {
  if (sec == null || !isFinite(sec)) return '';
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

/** Có bản singable không. */
export const hasSingable = (p) => !!p?.singable?.lyrics?.trim();
