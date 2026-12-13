// Trang Singable: danh sách bản lời Việt hát được + trình phát chạy lời theo nhạc
import { esc, el, displayTitle, plainTitle, youtubeId, lsGet, lsSet, placeholderCover, accentStyle, norm, debounce } from '../util.js';
import { hydrateMedia, toast } from '../ui.js';
import { markdown } from '../markdown.js';
import { parseTimed, hasSingable, fmtTime, FORMAT_LABEL } from '../timed.js';

const coverHTML = (p, alt = '') =>
  p.cover ? `<img data-media="${esc(p.cover)}" data-v="${esc(p.updatedAt)}" alt="${esc(alt)}" loading="lazy">` : placeholderCover(p);

const singList = (store) =>
  store
    .list()
    .filter(hasSingable)
    .sort((a, b) => (b.singable.addedAt || b.createdAt || '').localeCompare(a.singable.addedAt || a.createdAt || ''));

/* =================== Danh sách =================== */
export function singableListView(ctx) {
  const { store, app, params } = ctx;
  const all = singList(store);
  const q = params.get('q') || '';
  const root = el(`<div class="sing-page">
    <header class="page-head">
      <h1 class="page-title">Singable</h1>
      <p class="muted">Lời Việt hát được theo nhạc. Mở một bài để xem lời chạy theo video, dòng đang hát sẽ sáng lên; bấm vào dòng nào để tua tới đó.</p>
      ${all.length > 6 ? `<input class="input search sing-search" type="search" placeholder="Tìm bài, circle, lời…" value="${esc(q)}" aria-label="Tìm bản singable">` : ''}
    </header>
    <div class="sing-results"></div>
  </div>`);
  const results = root.querySelector('.sing-results');

  function render(query) {
    const words = norm(query).split(/\s+/).filter(Boolean);
    const list = words.length ? all.filter((p) => store.matches(p, query)) : all;
    if (!all.length) {
      results.innerHTML = `<div class="empty"><div class="empty-icon">🎤</div><h2>Chưa có bản singable nào</h2>${
        app.editing
          ? '<p>Mở một bài → <strong>✎ Sửa</strong> → phần <strong>Singable</strong>, dán lời SRT/LRC hoặc chọn file.</p>'
          : '<p>Các bản lời Việt hát được sẽ xuất hiện ở đây.</p>'
      }</div>`;
      return;
    }
    if (!list.length) {
      results.innerHTML = `<div class="empty small"><p>Không có bài nào khớp “${esc(query)}”.</p></div>`;
      return;
    }
    results.innerHTML = `<div class="gallery">${list
      .map((p) => {
        const t = displayTitle(p);
        const { format, cues } = parseTimed(p.singable.lyrics);
        const timed = format && format !== 'plain';
        return `<a class="gcard pa" style="${accentStyle(p)}" href="#/sing/${esc(p.id)}">
          <div class="gcover">${coverHTML(p)}<span class="sing-badge" aria-hidden="true">🎤</span></div>
          <div class="gtitle">${esc(t.main)}</div>
          ${p.titleVI && (p.titleJP || p.titleRM) ? `<div class="gsub muted">${esc(p.titleVI)}</div>` : ''}
          <div class="muted small">${esc(p.circle[0] || '')}${p.circle[0] ? ' · ' : ''}${timed ? `${cues.length} câu` : 'chưa có thời gian'}</div>
        </a>`;
      })
      .join('')}</div>`;
    hydrateMedia(results, store.source);
  }

  const search = root.querySelector('.sing-search');
  search?.addEventListener(
    'input',
    debounce(() => {
      const v = search.value.trim();
      history.replaceState(null, '', v ? `#/singable?q=${encodeURIComponent(v)}` : '#/singable');
      render(v);
    }, 200),
  );
  render(q);
  return { el: root, title: 'Singable' };
}

/* =================== YouTube IFrame API =================== */
let ytLoading = null;
function loadYT() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytLoading) return ytLoading;
  ytLoading = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      ytLoading = null;
      s.remove();
      reject(new Error('Không tải được YouTube'));
    };
    document.head.appendChild(s);
  });
  return ytLoading;
}

/* =================== Trình phát =================== */
export function singView(ctx, id) {
  const { store, app } = ctx;
  const p = store.get(id);
  if (!p || p.trashedAt || !hasSingable(p)) {
    return {
      el: el(`<div class="empty"><h2>Không có bản singable</h2><p>Bài này chưa có lời hát được, hoặc đã bị xoá.</p><a class="btn" href="#/singable">← Danh sách Singable</a></div>`),
      title: 'Singable',
    };
  }
  const t = displayTitle(p);
  const { format, cues: rawCues } = parseTimed(p.singable.lyrics);
  const cues = rawCues.slice();
  const timed = format !== 'plain';
  if (timed) cues.sort((a, b) => a.start - b.start);
  const yt = youtubeId(p.youtube);
  const hasLocal = !!p.audio && store.source.canPlayPrivate();
  const canTune = app.editing && store.writable && !!yt && timed;
  let offset = p.singable.offset || 0;
  let src = lsGet('vsub-singsrc', 'yt');
  if (src === 'yt' && !yt) src = 'local';
  if (src === 'local' && !hasLocal) src = yt ? 'yt' : '';

  // Dòng trống giữa các câu: lời thường giữ nguyên, lời có thời gian thì ngắt khi nghỉ > 3 giây
  const gapBefore = (c, i) => (timed ? i > 0 && c.start - (cues[i - 1].end ?? cues[i - 1].start) > 3 : c.gapBefore);

  const root = el(`<article class="post sing pa${app.editing ? ' show-times' : ''}" style="${accentStyle(p)}">
    <header class="post-hero compact">
      <div class="hero-inner">
        <a class="hero-cover" href="#/post/${esc(p.id)}" tabindex="-1" aria-hidden="true">${coverHTML(p)}</a>
        <div class="hero-text">
          <div class="eyebrow">Singable${p.circle[0] ? ` · ${esc(p.circle[0])}` : ''}</div>
          <h1 class="post-title"><span class="t-main">${esc(t.main)}</span>${t.rm ? `<span class="t-sep"> | </span><span class="t-rm">${esc(t.rm)}</span>` : ''}</h1>
          ${t.vi ? `<p class="post-vi">${esc(t.vi)}</p>` : ''}
          <div class="fmeta muted small"><a href="#/post/${esc(p.id)}">Bản dịch nghĩa →</a> · <a href="#/singable">Tất cả bản singable</a>${
            app.editing ? ` · <a href="#/edit/${esc(p.id)}">✎ Sửa</a>` : ''
          }</div>
        </div>
      </div>
    </header>

    <div class="sing-stage">
      <div class="sing-media">
        ${
          yt && hasLocal
            ? `<div class="seg small sing-src" role="group" aria-label="Nguồn nhạc"><button type="button" data-src="yt">YouTube</button><button type="button" data-src="local">File trong máy</button></div>`
            : ''
        }
        ${yt ? `<div class="yt sing-yt" hidden><div class="ytp"></div></div>` : ''}
        ${hasLocal ? `<div class="local-audio sing-local" hidden><audio controls preload="metadata" data-media="${esc(p.audio)}"></audio><div class="muted small">🔒 ${esc(p.audioName || p.audio)}</div></div>` : ''}
        ${!yt && !hasLocal ? '<p class="muted small">Bài chưa có link YouTube nên lời chưa chạy theo nhạc được.</p>' : ''}
        <div class="sing-status muted small" aria-live="off">
          ${timed ? `<span class="sing-clock">00:00.0</span> · ${FORMAT_LABEL[format]} · ${cues.length} câu` : 'Lời chưa có thời gian, chỉ hiện để đọc.'}
        </div>
        ${
          canTune
            ? `<div class="sing-tune small" title="Dùng khi video YouTube nhanh/chậm hơn file bạn canh thời gian">
                <span>Lệch YouTube</span>
                <button type="button" class="btn small-btn" data-nudge="-0.1">−0.1s</button>
                <output class="sing-offset">${offset.toFixed(1)}s</output>
                <button type="button" class="btn small-btn" data-nudge="0.1">+0.1s</button>
                <button type="button" class="btn small-btn primary sing-offset-save" hidden>Lưu</button>
              </div>`
            : ''
        }
        ${p.singable.note.trim() ? `<div class="md sing-note">${markdown(p.singable.note)}</div>` : ''}
      </div>

      <div class="sing-lines-wrap">
        <ol class="sing-lines${timed ? ' timed' : ''}">
          ${cues
            .map(
              (c, i) =>
                `<li class="sl${gapBefore(c, i) ? ' gap' : ''}" data-i="${i}">${
                  timed
                    ? `<button type="button" class="sl-btn" data-i="${i}"><span class="sl-time">${fmtTime(c.start)}</span><span class="sl-text">${esc(c.text).replace(/\n/g, '<br>')}</span></button>`
                    : `<span class="sl-text">${esc(c.text)}</span>`
                }</li>`,
            )
            .join('')}
        </ol>
        <button type="button" class="btn small-btn sing-follow" hidden>↓ Theo dòng đang hát</button>
      </div>
    </div>
  </article>`);

  const lines = [...root.querySelectorAll('.sl')];
  const wrap = root.querySelector('.sing-lines-wrap');
  const followBtn = root.querySelector('.sing-follow');
  const clock = root.querySelector('.sing-clock');
  const ytBox = root.querySelector('.sing-yt');
  const localBox = root.querySelector('.sing-local');
  const audio = localBox?.querySelector('audio');
  let player = null;
  let ytState = -1;
  let ytLast = 0;
  let ytStamp = 0;
  let alive = true;
  let raf = 0;
  let cur = -2;
  let lastUserScroll = 0;

  /* ---------- nguồn nhạc ---------- */
  function ensurePlayer() {
    if (player || !yt) return;
    player = 'loading';
    loadYT()
      .then((YT) => {
        if (!alive) return;
        player = new YT.Player(ytBox.querySelector('.ytp'), {
          host: 'https://www.youtube-nocookie.com',
          videoId: yt,
          playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
          events: {
            onStateChange: (e) => {
              ytState = e.data;
              ytStamp = performance.now();
              tick();
            },
          },
        });
      })
      .catch(() => {
        player = null;
        ytBox.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${yt}" title="YouTube" allowfullscreen></iframe>`;
        toast('Không tải được trình phát YouTube, lời sẽ không chạy theo video.', 'error', 5000);
      });
  }
  function setSrc(s) {
    if (s === 'local' && player?.pauseVideo) player.pauseVideo();
    if (s === 'yt' && audio) audio.pause();
    src = s;
    if (ytBox) ytBox.hidden = s !== 'yt';
    if (localBox) localBox.hidden = s !== 'local';
    root.querySelectorAll('[data-src]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.src === s)));
    if (s === 'yt') ensurePlayer();
    cur = -2;
    tick();
  }
  root.querySelectorAll('[data-src]').forEach((b) =>
    b.addEventListener('click', () => {
      lsSet('vsub-singsrc', b.dataset.src);
      setSrc(b.dataset.src);
    }),
  );

  const ytPlaying = () => ytState === 1;
  /** Thời gian theo lời (giây). YouTube chỉ báo thời gian vài lần mỗi giây → nội suy cho mượt. */
  function lyricTime() {
    if (src === 'local' && audio) return audio.currentTime;
    if (src === 'yt' && player?.getCurrentTime) {
      const now = performance.now();
      const v = player.getCurrentTime() || 0;
      if (v !== ytLast) {
        ytLast = v;
        ytStamp = now;
      }
      const rate = player.getPlaybackRate?.() || 1;
      const est = ytPlaying() ? ytLast + (Math.min(now - ytStamp, 1000) / 1000) * rate : ytLast;
      return est - offset;
    }
    return 0;
  }
  const isPlaying = () => (src === 'local' ? audio && !audio.paused : ytPlaying());

  function seek(sec) {
    const s = Math.max(0, sec);
    if (src === 'local' && audio) {
      audio.currentTime = s;
      audio.play().catch(() => {});
    } else if (player?.seekTo) {
      player.seekTo(s + offset, true);
      player.playVideo();
      ytLast = s + offset;
      ytStamp = performance.now();
    }
    lastUserScroll = 0;
    followBtn.hidden = true;
  }

  /* ---------- đồng bộ dòng ---------- */
  function indexAt(tm) {
    let i = -1;
    for (let k = 0; k < cues.length; k++) {
      if (cues[k].start <= tm + 0.05) i = k;
      else break;
    }
    if (i < 0) return { active: -1, past: -1 };
    const c = cues[i];
    const next = cues[i + 1];
    // Đoạn nhạc dạo dài: hết câu rồi mà câu sau còn xa → không sáng dòng nào
    const resting = c.end != null && tm > c.end + 0.6 && (!next || next.start - c.end > 2.5);
    return { active: resting ? -1 : i, past: i };
  }
  function scrollToLine(li, smooth = true) {
    const behavior = smooth ? 'smooth' : 'auto';
    const inner = getComputedStyle(wrap).overflowY !== 'visible' && wrap.scrollHeight > wrap.clientHeight + 4;
    if (inner) {
      wrap.scrollTo({ top: li.offsetTop - wrap.clientHeight * 0.35, behavior });
    } else {
      const media = root.querySelector('.sing-media');
      const stickTop = getComputedStyle(media).position === 'sticky' ? media.getBoundingClientRect().bottom : 0;
      const room = innerHeight - stickTop;
      window.scrollTo({ top: scrollY + li.getBoundingClientRect().top - stickTop - room * 0.3, behavior });
    }
  }
  function tick() {
    if (!timed) return;
    const tm = lyricTime();
    if (clock) clock.textContent = fmtTime(tm);
    const { active, past } = indexAt(tm);
    const key = active * 100000 + past;
    if (key !== cur) {
      cur = key;
      lines.forEach((li, i) => {
        li.classList.toggle('on', i === active);
        li.classList.toggle('past', i < past || (i === past && active < 0));
      });
      if (active >= 0 && isPlaying() && performance.now() - lastUserScroll > 4000) scrollToLine(lines[active]);
    }
  }
  function loop() {
    if (!alive) return;
    tick();
    raf = requestAnimationFrame(loop);
  }

  /* ---------- người dùng tự cuộn → tạm dừng tự cuộn ---------- */
  const onUserScroll = () => {
    if (!isPlaying()) return;
    lastUserScroll = performance.now();
    followBtn.hidden = false;
  };
  for (const ev of ['wheel', 'touchmove']) {
    wrap.addEventListener(ev, onUserScroll, { passive: true });
    window.addEventListener(ev, onUserScroll, { passive: true });
  }
  followBtn.addEventListener('click', () => {
    lastUserScroll = 0;
    followBtn.hidden = true;
    const { active, past } = indexAt(lyricTime());
    const li = lines[active >= 0 ? active : Math.max(past, 0)];
    if (li) scrollToLine(li);
  });

  root.querySelector('.sing-lines').addEventListener('click', (e) => {
    const b = e.target.closest('.sl-btn');
    if (!b) return;
    if (!src) {
      toast('Bài chưa có nguồn nhạc để tua.', 'info');
      return;
    }
    seek(cues[Number(b.dataset.i)].start);
  });

  /* ---------- chỉnh độ lệch (chế độ biên tập) ---------- */
  if (canTune) {
    const out = root.querySelector('.sing-offset');
    const saveBtn = root.querySelector('.sing-offset-save');
    root.querySelectorAll('[data-nudge]').forEach((b) =>
      b.addEventListener('click', () => {
        offset = Math.round((offset + Number(b.dataset.nudge)) * 10) / 10;
        out.textContent = `${offset.toFixed(1)}s`;
        saveBtn.hidden = offset === (p.singable.offset || 0);
        cur = -2;
      }),
    );
    saveBtn.addEventListener('click', async () => {
      try {
        const fresh = store.get(p.id);
        await store.save({ ...fresh, singable: { ...fresh.singable, offset } });
        p.singable.offset = offset;
        saveBtn.hidden = true;
        toast('Đã lưu độ lệch YouTube.', 'ok');
      } catch (e) {
        toast(e.message, 'error', 6000);
      }
    });
  }

  if (src) setSrc(src);
  hydrateMedia(root, store.source);
  // rAF cho mượt; thêm nhịp 250ms dự phòng khi tab bị ẩn (rAF tạm dừng)
  let timer = 0;
  if (timed) {
    raf = requestAnimationFrame(loop);
    timer = setInterval(tick, 250);
    if (audio) for (const ev of ['seeked', 'play', 'pause']) audio.addEventListener(ev, tick);
  }

  return {
    el: root,
    title: `${plainTitle(p)} · Singable`,
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      clearInterval(timer);
      for (const ev of ['wheel', 'touchmove']) window.removeEventListener(ev, onUserScroll);
      if (player?.destroy) player.destroy();
      audio?.pause();
    },
  };
}
