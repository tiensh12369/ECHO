(() => {
  const STORAGE_KEY = 'echo_quotes_v1';
  const THEME_KEY = 'echo_theme_v1';
  const MEDIA_DB_NAME = 'echo_media_db';
  const MEDIA_STORE_NAME = 'images';

  // ===========================
  // INDEXEDDB IMAGE STORE + COMPRESSION
  // ===========================
  const imageCache = new Map(); // id -> dataUrl
  let mediaDbPromise = null;

  function openMediaDb() {
    if (mediaDbPromise) return mediaDbPromise;
    mediaDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
          db.createObjectStore(MEDIA_STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return mediaDbPromise;
  }

  async function saveImageToDb(id, dataUrl) {
    imageCache.set(id, dataUrl);
    try {
      const db = await openMediaDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
        tx.objectStore(MEDIA_STORE_NAME).put({ id, dataUrl });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Fallback: stays in memory for this session
    }
  }

  async function deleteImagesFromDb(ids) {
    if (!ids || ids.length === 0) return;
    ids.forEach((id) => imageCache.delete(id));
    try {
      const db = await openMediaDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
        const store = tx.objectStore(MEDIA_STORE_NAME);
        ids.forEach((id) => store.delete(id));
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  }

  async function hydrateImageCache(quotes) {
    const needed = new Set();
    quotes.forEach((q) => (q.imageIds || []).forEach((id) => needed.add(id)));
    if (needed.size === 0) return;
    try {
      const db = await openMediaDb();
      await new Promise((resolve) => {
        const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
        const store = tx.objectStore(MEDIA_STORE_NAME);
        let pending = needed.size;
        needed.forEach((id) => {
          const req = store.get(id);
          req.onsuccess = () => {
            if (req.result && req.result.dataUrl) {
              imageCache.set(id, req.result.dataUrl);
            }
            pending -= 1;
            if (pending === 0) resolve();
          };
          req.onerror = () => {
            pending -= 1;
            if (pending === 0) resolve();
          };
        });
      });
    } catch {
      // ignore
    }
  }

  function compressImageFile(file, maxEdge = 960, quality = 0.78) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read error'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('decode error'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxEdge || height > maxEdge) {
            if (width >= height) {
              height = Math.round((height * maxEdge) / width);
              width = maxEdge;
            } else {
              width = Math.round((width * maxEdge) / height);
              height = maxEdge;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  const SOURCES = {
    youtube: { id: 'youtube', label: 'YouTube', color: '#EF4444' },
    instagram: { id: 'instagram', label: 'Instagram', color: '#EC4899' },
    threads: { id: 'threads', label: 'Threads', color: '#52525B' },
    x: { id: 'x', label: 'X', color: '#111111' },
    book: { id: 'book', label: 'Book', color: '#D97706' },
    web: { id: 'web', label: 'Web', color: '#2563EB' },
    etc: { id: 'etc', label: 'Etc', color: '#10B981' }
  };

  const LENGTH_META = {
    short: { id: 'short', label: '한 줄', modeLabel: '한 줄 · 포스터' },
    medium: { id: 'medium', label: '짧은 글', modeLabel: '짧은 글 · 인용 카드' },
    long: { id: 'long', label: '긴 글', modeLabel: '긴 글 · 에디토리얼' }
  };

  function getVisualLength(text) {
    const clean = stripHighlightSyntax(text).trim();
    let units = 0;
    for (const ch of clean) {
      units += /[가-힣ㄱ-ㅎㅏ-ㅣ\u3000-\u9fff]/.test(ch) ? 1 : 0.55;
    }
    return units;
  }

  function getLengthCategory(text) {
    const units = getVisualLength(text);
    if (units <= 38) return 'short';
    if (units <= 150) return 'medium';
    return 'long';
  }

  function stripHighlightSyntax(text) {
    return String(text || '').replace(/==([^=\n][^=]*?)==/g, '$1');
  }

  function formatQuoteHtml(text) {
    return escapeHtml(text).replace(/==([^=\n][^=]*?)==/g, '<mark class="echo-mark">$1</mark>');
  }

  function daysSinceDate(iso) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(`${iso}T00:00:00`);
    return Math.round((today - target) / 86400000);
  }

  function formatDateISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function daysOffsetISO(offsetDays) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return formatDateISO(d);
  }

  function formatDisplayDate(iso) {
    return iso.replaceAll('-', '.');
  }

  function daysAgoText(iso) {
    const diff = daysSinceDate(iso);
    if (diff <= 0) return '오늘 저장';
    if (diff === 1) return '어제 저장';
    return `${diff}일 전 저장`;
  }

  function loadQuotes() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const cleaned = parsed.filter((q) => q && !String(q.id || '').startsWith('seed-'));
      if (cleaned.length !== parsed.length) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
      }
      return cleaned;
    } catch {
      return [];
    }
  }

  function saveQuotes(quotes) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(quotes));
  }

  // App State
  const todayDate = new Date();
  const state = {
    quotes: loadQuotes(),
    view: 'today',
    currentQuoteId: null,
    calYear: todayDate.getFullYear(),
    calMonth: todayDate.getMonth(), // 0-indexed
    selectedDate: formatDateISO(todayDate),
    filterSource: 'all',
    filterLength: 'all',
    searchQuery: '',
    selectedWord: null,
    selectedPlanetId: null,
    wordsMode: 'planets', // 'planets' | 'constellation'
    modalSource: 'youtube',
    modalImages: [] // [{ id, dataUrl, isNew }]
  };

  let calSlideTimer = null;
  const dustedQuoteIds = new Set();

  // Theme Management (Light <-> Dark)
  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    localStorage.setItem(THEME_KEY, resolved);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', resolved === 'dark' ? '#0f0f11' : '#ffffff');
  }

  applyTheme(localStorage.getItem(THEME_KEY) || 'light');

  // Weighted random pick: prefers quotes not shown recently
  function pickRandomQuote(excludeId = null) {
    const pool = state.quotes.filter((q) => q.id !== excludeId);
    const candidates = pool.length > 0 ? pool : state.quotes;
    if (candidates.length === 0) return null;

    const now = Date.now();
    const weights = candidates.map((q) => {
      const hoursSinceSeen = Math.max(1, (now - (q.lastSeenAt || 0)) / 3600000);
      return Math.min(hoursSinceSeen, 720);
    });
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }

  function markQuoteSeen(quote) {
    if (!quote) return;
    quote.revisits = (quote.revisits || 0) + 1;
    quote.lastSeenAt = Date.now();
    saveQuotes(state.quotes);
  }

  function showQuoteById(id, incrementVisit = false) {
    const q = state.quotes.find((item) => item.id === id);
    if (!q) return;
    state.currentQuoteId = q.id;
    if (incrementVisit) markQuoteSeen(q);
    switchView('today');
    renderToday();
  }

  // DOM References
  const totalCountEl = document.getElementById('total-count');
  const todayStageEl = document.getElementById('today-stage');
  const todayControlsEl = document.getElementById('today-controls');
  const calTitleEl = document.getElementById('cal-month-title');
  const calSummaryEl = document.getElementById('cal-summary');
  const calGridEl = document.getElementById('cal-grid');
  const calDayDetailEl = document.getElementById('cal-day-detail');
  const sourceFiltersEl = document.getElementById('source-filters');
  const lengthFiltersEl = document.getElementById('length-filters');
  const archiveListEl = document.getElementById('archive-list');
  const archiveSearchEl = document.getElementById('archive-search');
  const wordsContentEl = document.getElementById('words-content');
  const wordsSubtitleEl = document.getElementById('words-subtitle');
  const wordsClearBtn = document.getElementById('words-clear-selection');
  const clearSamplesBtnEl = document.getElementById('clear-samples-btn');

  const modalBackdropEl = document.getElementById('modal-backdrop');
  const modalTitleEl = document.getElementById('modal-title');
  const quoteFormEl = document.getElementById('quote-form');
  const fieldIdEl = document.getElementById('field-id');
  const fieldTextEl = document.getElementById('field-text');
  const fieldUrlEl = document.getElementById('field-url');
  const fieldDetailEl = document.getElementById('field-detail');
  const fieldDateEl = document.getElementById('field-date');
  const liveLengthBadgeEl = document.getElementById('live-length-badge');
  const sourcePickerEl = document.getElementById('source-picker');
  const submitLabelEl = document.getElementById('submit-label');
  const fieldImagesEl = document.getElementById('field-images');
  const imageDropzoneEl = document.getElementById('image-dropzone');
  const modalImagePreviewsEl = document.getElementById('modal-image-previews');
  const imageCountHintEl = document.getElementById('image-count-hint');
  const lightboxEl = document.getElementById('lightbox');
  const lightboxImgEl = document.getElementById('lightbox-img');
  const posterBtnEl = document.getElementById('poster-btn');
  const posterMenuEl = document.getElementById('poster-menu');
  const themeToggleBtnEl = document.getElementById('theme-toggle-btn');
  const wrapHighlightBtnEl = document.getElementById('wrap-highlight-btn');
  const toastEl = document.getElementById('toast');

  function openLightbox(src) {
    lightboxImgEl.src = src;
    lightboxEl.hidden = false;
  }

  function closeLightbox() {
    lightboxEl.hidden = true;
    lightboxImgEl.src = '';
  }

  function renderCarouselHtml(urls, carouselId) {
    if (!urls || urls.length === 0) return '';
    const slides = urls
      .map((src) => `<img class="photo-carousel-item" src="${src}" alt="첨부 사진" />`)
      .join('');
    const controls =
      urls.length > 1
        ? `
          <button class="carousel-btn carousel-btn--prev" type="button" aria-label="이전 사진">‹</button>
          <button class="carousel-btn carousel-btn--next" type="button" aria-label="다음 사진">›</button>
          <div class="carousel-dots">
            ${urls
              .map((_, i) => `<button class="carousel-dot ${i === 0 ? 'is-active' : ''}" type="button" data-idx="${i}" aria-label="${i + 1}번 사진"></button>`)
              .join('')}
          </div>
        `
        : '';
    return `
      <div class="photo-carousel" data-carousel="${carouselId}" data-count="${urls.length}">
        <div class="photo-carousel-track">${slides}</div>
        ${controls}
      </div>
    `;
  }

  function bindCarousels(container) {
    container.querySelectorAll('.photo-carousel').forEach((carousel) => {
      const track = carousel.querySelector('.photo-carousel-track');
      const count = Number(carousel.dataset.count || 0);
      let idx = 0;

      const update = () => {
        track.style.transform = `translateX(-${idx * 100}%)`;
        carousel.querySelectorAll('.carousel-dot').forEach((d, i) => {
          d.classList.toggle('is-active', i === idx);
        });
      };

      const prevBtn = carousel.querySelector('.carousel-btn--prev');
      const nextBtn = carousel.querySelector('.carousel-btn--next');
      if (prevBtn) {
        prevBtn.addEventListener('click', () => {
          idx = (idx - 1 + count) % count;
          update();
        });
      }
      if (nextBtn) {
        nextBtn.addEventListener('click', () => {
          idx = (idx + 1) % count;
          update();
        });
      }
      carousel.querySelectorAll('.carousel-dot').forEach((dot) => {
        dot.addEventListener('click', () => {
          idx = Number(dot.dataset.idx || 0);
          update();
        });
      });
      carousel.querySelectorAll('.photo-carousel-item').forEach((img) => {
        img.addEventListener('click', () => openLightbox(img.src));
      });
    });
  }

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2200);
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function switchView(viewName) {
    state.view = viewName;
    document.querySelectorAll('.nav-tab').forEach((tab) => {
      tab.classList.toggle('is-active', tab.dataset.view === viewName);
    });
    document.querySelectorAll('.view').forEach((sec) => {
      sec.classList.toggle('is-active', sec.id === `view-${viewName}`);
    });
    if (viewName !== 'calendar' && calSlideTimer) {
      clearInterval(calSlideTimer);
      calSlideTimer = null;
    }
    if (viewName === 'calendar') renderCalendar();
    if (viewName === 'words') renderWords();
    if (viewName === 'archive') renderArchive();
  }

  function renderHeaderCount() {
    totalCountEl.textContent = String(state.quotes.length);
  }

  // ===========================
  // RENDER: TODAY VIEW
  // ===========================
  function loadSampleQuotes() {
    const samples = [
      {
        id: `sample-${Date.now()}-1`,
        text: '완벽하려는 마음이 시작을 가장 오래 미룬다.',
        source: 'youtube',
        detail: '14:22 · 샘플 문장',
        url: '',
        date: daysOffsetISO(-21),
        revisits: 4,
        lastSeenAt: Date.now() - 86400000 * 5,
        isSample: true
      },
      {
        id: `sample-${Date.now()}-2`,
        text: 'Simplicity is the ultimate sophistication.',
        source: 'book',
        detail: 'p.48 · Sample',
        url: '',
        date: daysOffsetISO(-8),
        revisits: 2,
        lastSeenAt: Date.now() - 86400000 * 2,
        isSample: true
      },
      {
        id: `sample-${Date.now()}-3`,
        text: '좋은 문장을 만났을 때 캡처만 해두면 뇌는 저장했다고 착각한다. ==가끔 우연히 다시 마주쳐야 비로소 내 생각이 된다.==',
        source: 'youtube',
        detail: '08:15 · 북토크 샘플',
        url: '',
        date: daysOffsetISO(-4),
        revisits: 3,
        lastSeenAt: Date.now() - 86400000,
        isSample: true
      },
      {
        id: `sample-${Date.now()}-4`,
        text: '취향은 결국 내가 무엇을 오래 바라봤는가의 총합이다.',
        source: 'threads',
        detail: '@sample_note',
        url: '',
        date: daysOffsetISO(-2),
        revisits: 2,
        lastSeenAt: Date.now() - 3600000 * 5,
        isSample: true
      },
      {
        id: `sample-${Date.now()}-5`,
        text: '무언가를 꾸준히 기록하는 사람들에게는 공통점이 하나 있다. 그들은 기록을 남에게 보여줄 결과물이 아니라 ==미래의 나에게 보내는 힌트==로 여긴다.\n\n당장은 사소해 보이는 한 줄의 메모도, 몇 달 뒤 완전히 다른 고민을 하고 있을 때 우연히 다시 읽으면 전혀 새로운 맥락으로 다가온다.',
        source: 'book',
        detail: 'p.142 · 샘플 에디토리얼',
        url: '',
        date: daysOffsetISO(0),
        revisits: 1,
        lastSeenAt: Date.now(),
        isSample: true
      }
    ];
    state.quotes = [...samples, ...state.quotes];
    saveQuotes(state.quotes);
    state.currentQuoteId = samples[0].id;
    renderHeaderCount();
    if (state.view === 'today') renderToday();
    if (state.view === 'calendar') renderCalendar();
    if (state.view === 'words') renderWords();
    if (state.view === 'archive') renderArchive();
    showToast('샘플 문장 5개를 불러왔습니다. 목록 탭에서 언제든 비울 수 있습니다.');
  }

  function renderToday() {
    renderHeaderCount();
    const quote = state.quotes.find((q) => q.id === state.currentQuoteId);

    if (!quote) {
      todayControlsEl.style.display = 'none';
      todayStageEl.innerHTML = `
        <div class="empty-state">
          <p>아직 기록된 문장이 없습니다.<br />감명 깊은 첫 문장을 남겨보세요.</p>
          <div class="empty-state-actions">
            <button id="empty-add-btn" class="btn-primary" type="button">+ 첫 문장 기록하기</button>
            <button id="empty-sample-btn" class="btn-outline" type="button">샘플로 체험해보기</button>
          </div>
        </div>
      `;
      const btn = document.getElementById('empty-add-btn');
      if (btn) btn.addEventListener('click', () => openModal());
      const sampleBtn = document.getElementById('empty-sample-btn');
      if (sampleBtn) sampleBtn.addEventListener('click', loadSampleQuotes);
      return;
    }

    todayControlsEl.style.display = 'flex';
    const src = SOURCES[quote.source] || SOURCES.etc;
    const lenType = getLengthCategory(quote.text);
    const lenMeta = LENGTH_META[lenType];
    const cleanText = stripHighlightSyntax(quote.text).trim();
    const charCount = cleanText.length;
    const readMin = Math.max(1, Math.round(charCount / 280));
    const idxNum = String(state.quotes.findIndex((q) => q.id === quote.id) + 1).padStart(3, '0');
    const ageDays = daysSinceDate(quote.date);
    const isDusty = ageDays >= 14 && !dustedQuoteIds.has(quote.id);

    let bodyHtml = '';
    if (lenType === 'short') {
      bodyHtml = `
        <div class="quote-body--short">
          <p class="quote-text">${formatQuoteHtml(quote.text)}</p>
        </div>
      `;
    } else if (lenType === 'medium') {
      bodyHtml = `
        <div class="quote-body--medium" style="--accent-color: ${src.color}">
          <p class="quote-text">${formatQuoteHtml(quote.text)}</p>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="quote-body--long">
          <div class="editorial-kicker">
            <span>LONG NOTE · NO.${idxNum}</span>
            <span>${charCount}자 · 약 ${readMin}분 읽기</span>
          </div>
          <p class="quote-text">${formatQuoteHtml(quote.text)}</p>
        </div>
      `;
    }

    const wrappedBodyHtml = isDusty
      ? `
        <div id="dust-zone" class="quote-dust-zone is-dusty" role="button" tabindex="0" aria-label="먼지 털어내기">
          <div class="quote-dust-content">${bodyHtml}</div>
          <div class="dust-overlay">
            <span class="dust-pill">✦ ${ageDays}일 만에 꺼내온 문장 · 눌러서 먼지 털기</span>
          </div>
        </div>
      `
      : bodyHtml;

    const ytProgress =
      src.id === 'youtube'
        ? `<div class="yt-progress-track"><div class="yt-progress-fill" style="width:${22 + ((charCount * 7) % 58)}%"></div></div>`
        : '';

    const detailHtml = quote.detail
      ? `<span class="source-detail">· ${escapeHtml(quote.detail)}</span>`
      : '';

    const sourceInner = `
      <span class="source-dot" style="background:${src.color}"></span>
      <span class="source-name">${src.label}</span>
      ${detailHtml}
      ${quote.url ? '<span class="source-detail">↗</span>' : ''}
    `;

    const sourceTag = quote.url
      ? `<a class="source-pill-inline" href="${escapeHtml(quote.url)}" target="_blank" rel="noopener noreferrer">${sourceInner}</a>`
      : `<span class="source-pill-inline">${sourceInner}</span>`;

    const quoteImageUrls = (quote.imageIds || [])
      .map((id) => imageCache.get(id))
      .filter(Boolean);
    const todayMediaHtml =
      quoteImageUrls.length > 0
        ? `<div class="today-media-wrap">${renderCarouselHtml(quoteImageUrls, `today-${quote.id}`)}</div>`
        : '';

    todayStageEl.innerHTML = `
      <article class="quote-card">
        <div class="quote-meta-top">
          <span class="mode-tag">${lenMeta.modeLabel}</span>
          <span>${daysAgoText(quote.date)} · ${quote.revisits || 1}번째 다시 만남</span>
        </div>

        ${wrappedBodyHtml}
        ${todayMediaHtml}

        <div class="quote-source-footer">
          ${ytProgress}
          <div class="source-row">
            ${sourceTag}
            <span class="source-date">${formatDisplayDate(quote.date)}</span>
          </div>
        </div>
      </article>
    `;

    const dustZone = document.getElementById('dust-zone');
    if (dustZone) {
      const clearDust = () => {
        dustedQuoteIds.add(quote.id);
        dustZone.classList.remove('is-dusty');
        const overlay = dustZone.querySelector('.dust-overlay');
        if (overlay) overlay.style.opacity = '0';
        showToast(`${ageDays}일 만의 문장을 다시 꺼내 읽었습니다.`);
      };
      dustZone.addEventListener('click', clearDust, { once: true });
      dustZone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          clearDust();
        }
      }, { once: true });
    }

    bindCarousels(todayStageEl);
  }

  // ===========================
  // RENDER: CALENDAR VIEW
  // ===========================
  function renderCalendar() {
    const year = state.calYear;
    const month = state.calMonth;
    calTitleEl.textContent = `${year}년 ${month + 1}월`;

    const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
    const monthQuotes = state.quotes.filter((q) => q.date.startsWith(monthPrefix));

    // Month source summary
    const countsBySource = {};
    monthQuotes.forEach((q) => {
      countsBySource[q.source] = (countsBySource[q.source] || 0) + 1;
    });

    const summaryItems = Object.entries(countsBySource)
      .sort((a, b) => b[1] - a[1])
      .map(([srcId, cnt]) => {
        const s = SOURCES[srcId] || SOURCES.etc;
        return `
          <span class="cal-summary-item">
            <span class="source-dot" style="background:${s.color}"></span>
            <span>${s.label} ${cnt}</span>
          </span>
        `;
      })
      .join('');

    calSummaryEl.innerHTML = `
      <strong>이번 달 ${monthQuotes.length}개 기록</strong>
      ${summaryItems || '<span style="color:var(--ink-muted)">아직 기록이 없습니다</span>'}
    `;

    // Build day map
    const byDate = {};
    monthQuotes.forEach((q) => {
      if (!byDate[q.date]) byDate[q.date] = [];
      byDate[q.date].push(q);
    });

    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const todayIso = formatDateISO(new Date());

    let gridHtml = '';
    for (let i = 0; i < firstDayOfWeek; i++) {
      gridHtml += `<div class="cal-cell is-empty"></div>`;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const list = byDate[iso] || [];
      const dayImages = [];
      list.forEach((q) => {
        (q.imageIds || []).forEach((id) => {
          const url = imageCache.get(id);
          if (url) dayImages.push(url);
        });
      });

      const classes = ['cal-cell'];
      if (list.length > 0) classes.push('has-quotes');
      if (dayImages.length > 0) classes.push('has-images');
      if (iso === todayIso) classes.push('is-today');
      if (iso === state.selectedDate) classes.push('is-selected');

      const visibleDots = list.slice(0, 4).map((q) => {
        const s = SOURCES[q.source] || SOURCES.etc;
        return `<span class="cal-dot" style="background:${s.color}"></span>`;
      }).join('');

      const moreHtml = list.length > 4 ? `<span class="cal-dot-more">+${list.length - 4}</span>` : '';

      const bgHtml =
        dayImages.length > 0
          ? `
            <div class="cal-cell-bg">
              <div class="cal-cell-slider" data-slide-count="${dayImages.length}" data-slide-idx="0">
                ${dayImages.map((src) => `<img class="cal-cell-slide" src="${src}" alt="" loading="lazy" />`).join('')}
              </div>
            </div>
            ${dayImages.length > 1 ? `<span class="cal-img-badge">${dayImages.length}</span>` : ''}
          `
          : '';

      gridHtml += `
        <button class="${classes.join(' ')}" type="button" data-date="${iso}">
          ${bgHtml}
          <span class="cal-day-num">${d}</span>
          <span class="cal-dots">${visibleDots}${moreHtml}</span>
        </button>
      `;
    }

    calGridEl.innerHTML = gridHtml;
    calGridEl.querySelectorAll('.cal-cell[data-date]').forEach((cell) => {
      cell.addEventListener('click', () => {
        state.selectedDate = cell.dataset.date;
        renderCalendar();
      });
    });

    // Auto-slide calendar cells that have 2+ images
    if (calSlideTimer) {
      clearInterval(calSlideTimer);
      calSlideTimer = null;
    }
    const multiSliders = Array.from(calGridEl.querySelectorAll('.cal-cell-slider')).filter(
      (el) => Number(el.dataset.slideCount) > 1
    );
    if (multiSliders.length > 0) {
      let tick = 0;
      calSlideTimer = setInterval(() => {
        tick += 1;
        multiSliders.forEach((slider, i) => {
          const total = Number(slider.dataset.slideCount);
          const nextIdx = (tick + i) % total;
          slider.dataset.slideIdx = String(nextIdx);
          slider.style.transform = `translateX(-${nextIdx * 100}%)`;
        });
      }, 2800);
    }

    renderCalendarDayDetail();
  }

  function renderCalendarDayDetail() {
    const iso = state.selectedDate;
    const list = state.quotes.filter((q) => q.date === iso);

    const dayImages = [];
    list.forEach((q) => {
      (q.imageIds || []).forEach((id) => {
        const url = imageCache.get(id);
        if (url) dayImages.push(url);
      });
    });

    const carouselHtml = renderCarouselHtml(dayImages, `cal-${iso}`);

    const itemsHtml =
      list.length > 0
        ? `<div class="archive-list">${list.map(renderArchiveItemHtml).join('')}</div>`
        : `<p style="color:var(--ink-muted); font-size:13px; margin:8px 0 0;">이 날짜에 저장된 문장이 없습니다.</p>`;

    calDayDetailEl.innerHTML = `
      <div class="cal-day-detail-header">
        <h3 class="cal-day-detail-title">${formatDisplayDate(iso)} (${list.length})</h3>
        <button id="cal-add-for-day" class="btn-ghost" type="button">+ 이 날짜에 기록</button>
      </div>
      ${carouselHtml}
      ${itemsHtml}
    `;

    document.getElementById('cal-add-for-day').addEventListener('click', () => {
      openModal(null, iso);
    });

    bindCarousels(calDayDetailEl);
    bindArchiveItemClicks(calDayDetailEl);
  }

  // ===========================
  // RENDER: WORDS VISUALIZATION
  // ===========================
  const STOPWORDS = new Set([
    '그리고', '그러나', '하지만', '그래서', '또한', '너무', '정말', '진짜', '그냥',
    '모든', '어떤', '이런', '그런', '저런', '것을', '것은', '것이', '것에', '것도',
    '수는', '수가', '수를', '있는', '없는', '하는', '되는', '된다', '한다', '했다',
    '내가', '나는', '나의', '나를', '우리', '결국', '가장', '대한', '위해', '통해',
    '때문', '정도', '같다', '같은', '아니', '아닌', '않는', '않고', '보다', '처럼',
    '에서', '으로', '까지', '부터', '이다', '입니다', '있다', '없다', '된다', '한다',
    'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'are', 'was', 'not', 'you', 'your',
    'is', 'to', 'of', 'in', 'it', 'be', 'as', 'on', 'at', 'by', 'an', 'or', 'if', 'we', 'he', 'she',
    'my', 'me', 'do', 'so', 'no', 'up', 'out', 'can', 'will', 'just', 'but', 'all', 'one', 'our',
    'its', 'who', 'how', 'why', 'what', 'when', 'where', 'which', 'been', 'were', 'being', 'would',
    'could', 'should', 'about', 'into', 'than', 'then', 'them', 'they', 'their', 'there', 'these',
    'those', 'more', 'most', 'very', 'much', 'some', 'such', 'only', 'also', 'even', 'has', 'had',
    'did', 'does', 'don', 'doesn', 'didn', 'won', 'isn', 'aren', 'wasn', 'weren', 'too', 'any',
    'own', 'same', 'over', 'after', 'before', 'between', 'through', 'during', 'without', 'again'
  ]);

  const KR_SUFFIXES = [
    '에서는', '으로는', '에게는', '이라는', '이라고', '처럼은',
    '에서', '으로', '에게', '까지', '부터', '처럼', '보다', '마저', '조차', '밖에',
    '이라는', '이란', '이다', '입니다', '하고', '하며', '했다', '한다', '하는', '되는',
    '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만'
  ];

  function extractWords(text) {
    const rawTokens = text.match(/#[가-힣a-zA-Z0-9_]+|[가-힣a-zA-Z0-9]{2,}/g) || [];
    const results = [];

    for (const raw of rawTokens) {
      let token = raw.startsWith('#') ? raw.slice(1) : raw;
      token = token.toLowerCase();

      if (/^\d+$/.test(token)) continue;

      if (/[가-힣]/.test(token) && !raw.startsWith('#')) {
        for (const suffix of KR_SUFFIXES) {
          if (token.endsWith(suffix) && token.length - suffix.length >= 2) {
            token = token.slice(0, -suffix.length);
            break;
          }
        }
      }

      if (token.length < 2) continue;
      if (STOPWORDS.has(token)) continue;
      results.push(token);
    }

    return results;
  }

  function analyzeWords(quotes) {
    const freqMap = new Map();
    const quoteMap = new Map(); // word -> Set(quoteId)
    const pairMap = new Map();  // "a||b" -> weight

    quotes.forEach((q) => {
      const words = extractWords(q.text);
      const uniqueInQuote = Array.from(new Set(words));

      words.forEach((w) => {
        freqMap.set(w, (freqMap.get(w) || 0) + 1);
      });

      uniqueInQuote.forEach((w) => {
        if (!quoteMap.has(w)) quoteMap.set(w, new Set());
        quoteMap.get(w).add(q.id);
      });

      for (let i = 0; i < uniqueInQuote.length; i++) {
        for (let j = i + 1; j < uniqueInQuote.length; j++) {
          const [a, b] = uniqueInQuote[i] < uniqueInQuote[j]
            ? [uniqueInQuote[i], uniqueInQuote[j]]
            : [uniqueInQuote[j], uniqueInQuote[i]];
          const key = `${a}||${b}`;
          pairMap.set(key, (pairMap.get(key) || 0) + 1);
        }
      }
    });

    const ranked = Array.from(freqMap.entries())
      .map(([word, count]) => ({
        word,
        count,
        quoteIds: Array.from(quoteMap.get(word) || [])
      }))
      .sort((a, b) => b.count - a.count || b.quoteIds.length - a.quoteIds.length || a.word.localeCompare(b.word));

    const topNodes = ranked.slice(0, 22);
    const nodeSet = new Set(topNodes.map((n) => n.word));

    const edges = [];
    pairMap.forEach((weight, key) => {
      const [source, target] = key.split('||');
      if (nodeSet.has(source) && nodeSet.has(target)) {
        edges.push({ source, target, weight });
      }
    });

    edges.sort((a, b) => b.weight - a.weight);

    return {
      totalUnique: ranked.length,
      ranked,
      nodes: topNodes,
      edges: edges.slice(0, 42)
    };
  }

  function layoutConstellation(nodes, edges, width, height) {
    const cx = width / 2;
    const cy = height / 2;
    const maxCount = Math.max(1, ...nodes.map((n) => n.count));

    // Deterministic initial placement on a golden-angle spiral
    const positioned = nodes.map((n, i) => {
      const angle = i * 2.3999632;
      const radius = i === 0 ? 0 : Math.min(width, height) * 0.34 * Math.sqrt(i / Math.max(1, nodes.length));
      const r = 6 + (n.count / maxCount) * 11;
      return {
        ...n,
        r,
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
        vx: 0,
        vy: 0
      };
    });

    const byWord = new Map(positioned.map((n) => [n.word, n]));

    // Lightweight force relaxation (75 steps)
    for (let iter = 0; iter < 75; iter++) {
      // Repulsion between all nodes
      for (let i = 0; i < positioned.length; i++) {
        for (let j = i + 1; j < positioned.length; j++) {
          const a = positioned[i];
          const b = positioned[j];
          const dx = b.x - a.x || 0.1;
          const dy = b.y - a.y || 0.1;
          const distSq = dx * dx + dy * dy;
          const dist = Math.sqrt(distSq);
          const minDist = a.r + b.r + 44;
          const force = dist < minDist ? (minDist - dist) * 0.22 : 950 / (distSq + 40);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Attraction along co-occurrence edges
      for (const e of edges) {
        const a = byWord.get(e.source);
        const b = byWord.get(e.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetDist = 86;
        const force = (dist - targetDist) * 0.03 * Math.min(e.weight, 3);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      // Gentle pull to center + boundary clamp
      const padX = 46;
      const padY = 34;
      for (const n of positioned) {
        n.vx += (cx - n.x) * 0.018;
        n.vy += (cy - n.y) * 0.018;
        n.vx *= 0.72;
        n.vy *= 0.72;
        n.x = Math.max(padX, Math.min(width - padX, n.x + n.vx));
        n.y = Math.max(padY, Math.min(height - padY, n.y + n.vy));
      }
    }

    return { positioned, byWord };
  }

  // Lightweight 0MB Semantic Concepts for short Korean/English quotes
  const SEMANTIC_CONCEPTS = [
    { id: 'growth', label: '성장 · 실행', terms: ['성장', '습관', '꾸준', '노력', '실행', '시작', '완벽', '목표', '도전', '배움', '연습', '근육', '실패', '성공', '집중', '몰입', '변화', '발전', '성장하', '미룬', '보폭', '걸음', 'growth', 'habit', 'consisten', 'effort', 'action', 'start', 'perfect', 'goal', 'learn', 'practice', 'fail', 'success', 'focus', 'change', 'discipline', 'progress', 'build', 'hungry', 'foolish'] },
    { id: 'mind', label: '마음 · 관계', terms: ['마음', '감정', '위로', '불안', '행복', '사랑', '관계', '사람', '어른', '우정', '가족', '이해', '공감', '진심', '고민', '외로', '믿음', '존중', '다정', '배려', '용기', '평온', 'mind', 'heart', 'feel', 'love', 'happy', 'happiness', 'people', 'friend', 'family', 'kind', 'empathy', 'trust', 'respect', 'courage', 'peace', 'calm', 'anxiety', 'alone', 'human', 'soul'] },
    { id: 'record', label: '기록 · 생각', terms: ['기록', '메모', '독서', '책', '문장', '생각', '글쓰기', '아이디어', '메모하', '정리', '아카이브', '기억', '힌트', '질문', '관점', '맥락', '지식', '공부', '인사이트', '통찰', '발견', 'write', 'writing', 'note', 'book', 'read', 'reading', 'quote', 'think', 'thought', 'idea', 'memory', 'question', 'perspective', 'knowledge', 'insight', 'wisdom', 'curios'] },
    { id: 'taste', label: '취향 · 미학', terms: ['취향', '디자인', '미학', '단순', '미니멀', '예술', '영화', '음악', '감각', '스타일', '아름다', '여백', '시선', '창작', '작품', '브랜드', '컬러', '사진', '장면', '분위기', 'taste', 'design', 'simple', 'simplicity', 'minimal', 'art', 'artist', 'beauty', 'beautiful', 'music', 'film', 'cinema', 'style', 'craft', 'create', 'creative', 'aesthetic', 'sophistication', 'space'] },
    { id: 'time', label: '시간 · 인생', terms: ['시간', '오늘', '내일', '미래', '과거', '순간', '인생', '삶', '하루', '계절', '나이', '청춘', '경험', '선택', '방향', '속도', '여유', '기다림', '흐름', 'time', 'today', 'tomorrow', 'future', 'past', 'moment', 'life', 'live', 'living', 'journey', 'choice', 'direction', 'patience', 'present', 'forever', 'age', 'experience'] },
    { id: 'work', label: '일 · 커리어', terms: ['일', '직업', '커리어', '회사', '팀', '리더', '협업', '프로젝트', '개발', '코딩', '기획', '문제', '해결', '전략', '가치', '돈', '경제', '투자', '생산성', '결과', 'work', 'career', 'job', 'team', 'leader', 'project', 'code', 'product', 'problem', 'solve', 'strategy', 'value', 'money', 'wealth', 'invest', 'startup', 'company', 'business'] }
  ];

  function buildQuoteVector(quote) {
    const vec = new Map();
    const words = extractWords(quote.text);
    const fullLower = quote.text.toLowerCase();

    // Keyword features
    words.forEach((w) => {
      vec.set(`w:${w}`, (vec.get(`w:${w}`) || 0) + 1);
    });

    // Semantic concept features (bridges short quotes that share meaning without exact words)
    SEMANTIC_CONCEPTS.forEach((concept) => {
      let hits = 0;
      for (const term of concept.terms) {
        if (fullLower.includes(term)) hits += 1;
      }
      if (hits > 0) {
        vec.set(`c:${concept.id}`, 1.8 + Math.min(hits, 3) * 0.5);
      }
    });

    // Normalize L2
    let normSq = 0;
    vec.forEach((v) => {
      normSq += v * v;
    });
    const norm = Math.sqrt(normSq) || 1;
    vec.forEach((v, k) => vec.set(k, v / norm));
    return { vec, words };
  }

  function cosineSim(vecA, vecB) {
    let dot = 0;
    const [small, large] = vecA.size <= vecB.size ? [vecA, vecB] : [vecB, vecA];
    small.forEach((v, k) => {
      const other = large.get(k);
      if (other) dot += v * other;
    });
    return dot;
  }

  function averageVectors(vecs) {
    const sum = new Map();
    vecs.forEach((v) => {
      v.forEach((val, k) => sum.set(k, (sum.get(k) || 0) + val));
    });
    let normSq = 0;
    sum.forEach((val) => {
      normSq += val * val;
    });
    const norm = Math.sqrt(normSq) || 1;
    sum.forEach((val, k) => sum.set(k, val / norm));
    return sum;
  }

  function buildPlanetClusters(quotes) {
    if (quotes.length === 0) return [];
    const items = quotes.map((q) => ({ quote: q, ...buildQuoteVector(q) }));

    // Greedy similarity clustering (stable, fast, great for 1~300 quotes)
    const clusters = [];
    const SIM_THRESHOLD = 0.24;
    const MAX_PLANETS = 7;

    items.forEach((item) => {
      let bestCluster = null;
      let bestSim = -1;
      for (const c of clusters) {
        const sim = cosineSim(item.vec, c.centroid);
        if (sim > bestSim) {
          bestSim = sim;
          bestCluster = c;
        }
      }

      if (bestCluster && (bestSim >= SIM_THRESHOLD || clusters.length >= MAX_PLANETS)) {
        bestCluster.items.push(item);
        bestCluster.centroid = averageVectors(bestCluster.items.map((i) => i.vec));
      } else {
        clusters.push({
          id: `planet-${clusters.length + 1}`,
          items: [item],
          centroid: new Map(item.vec)
        });
      }
    });

    // Name each planet using top keyword or matched semantic concept
    const conceptMap = new Map(SEMANTIC_CONCEPTS.map((c) => [c.id, c.label]));
    return clusters
      .map((c, idx) => {
        const wordFreq = new Map();
        const conceptFreq = new Map();
        c.items.forEach((it) => {
          it.words.forEach((w) => wordFreq.set(w, (wordFreq.get(w) || 0) + 1));
          it.vec.forEach((val, key) => {
            if (key.startsWith('c:')) {
              const cid = key.slice(2);
              conceptFreq.set(cid, (conceptFreq.get(cid) || 0) + val);
            }
          });
        });

        const topConcept = Array.from(conceptFreq.entries()).sort((a, b) => b[1] - a[1])[0];
        const topWords = Array.from(wordFreq.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 2)
          .map(([w]) => w);

        let name = `행성 ${idx + 1}`;
        if (topWords.length > 0 && wordFreq.get(topWords[0]) >= 2) {
          name = topWords[0];
        } else if (topConcept && conceptMap.has(topConcept[0])) {
          name = conceptMap.get(topConcept[0]);
        } else if (topWords.length > 0) {
          name = topWords[0];
        }

        return {
          id: c.id,
          name,
          keywords: topWords,
          quotes: c.items.map((it) => it.quote),
          centroid: c.centroid
        };
      })
      .sort((a, b) => b.quotes.length - a.quotes.length);
  }

  function layoutPlanets(planets, width, height) {
    const cx = width / 2;
    const cy = height / 2;
    const maxLen = Math.max(1, ...planets.map((p) => p.quotes.length));

    const positioned = planets.map((p, i) => {
      const angle = i * 2.3999632;
      const dist = planets.length === 1 ? 0 : Math.min(width, height) * 0.27;
      const coreR = 13 + (p.quotes.length / maxLen) * 13;
      const orbitR = coreR + 15 + Math.min(p.quotes.length, 8) * 1.4;
      return {
        ...p,
        coreR,
        orbitR,
        x: cx + Math.cos(angle) * dist,
        y: cy + Math.sin(angle) * dist,
        vx: 0,
        vy: 0
      };
    });

    // Build similarity links between planets
    const links = [];
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const sim = cosineSim(positioned[i].centroid, positioned[j].centroid);
        if (sim > 0.08) {
          links.push({ a: positioned[i], b: positioned[j], sim });
        }
      }
    }

    // Force separation so orbits don't collide
    for (let iter = 0; iter < 65; iter++) {
      for (let i = 0; i < positioned.length; i++) {
        for (let j = i + 1; j < positioned.length; j++) {
          const a = positioned[i];
          const b = positioned[j];
          const dx = b.x - a.x || 0.2;
          const dy = b.y - a.y || 0.2;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          const minDist = a.orbitR + b.orbitR + 26;
          if (dist < minDist) {
            const push = (minDist - dist) * 0.22;
            const fx = (dx / dist) * push;
            const fy = (dy / dist) * push;
            a.vx -= fx;
            a.vy -= fy;
            b.vx += fx;
            b.vy += fy;
          }
        }
      }

      for (const link of links) {
        const dx = link.b.x - link.a.x;
        const dy = link.b.y - link.a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const desired = link.a.orbitR + link.b.orbitR + 40;
        const pull = (dist - desired) * 0.02 * link.sim;
        link.a.vx += (dx / dist) * pull;
        link.a.vy += (dy / dist) * pull;
        link.b.vx -= (dx / dist) * pull;
        link.b.vy -= (dy / dist) * pull;
      }

      for (const p of positioned) {
        p.vx += (cx - p.x) * 0.025;
        p.vy += (cy - p.y) * 0.025;
        p.vx *= 0.7;
        p.vy *= 0.7;
        const padX = p.orbitR + 24;
        const padY = p.orbitR + 26;
        p.x = Math.max(padX, Math.min(width - padX, p.x + p.vx));
        p.y = Math.max(padY, Math.min(height - padY, p.y + p.vy));
      }
    }

    return { positioned, links };
  }

  function renderWords() {
    const analysis = analyzeWords(state.quotes);
    const planets = buildPlanetClusters(state.quotes);

    if (state.selectedWord && !analysis.ranked.some((r) => r.word === state.selectedWord)) {
      state.selectedWord = null;
    }
    if (state.selectedPlanetId && !planets.some((p) => p.id === state.selectedPlanetId)) {
      state.selectedPlanetId = null;
    }

    wordsClearBtn.hidden = !(state.selectedWord || state.selectedPlanetId);

    if (state.quotes.length === 0) {
      wordsSubtitleEl.textContent = '문장이 쌓이면 의미가 비슷한 문장끼리 행성으로 묶이고, 키워드 순위가 그려집니다.';
      wordsContentEl.innerHTML = `
        <div class="empty-state">
          <p>아직 분석할 문장이 없습니다.<br />문장을 기록하면 행성 지도와 키워드 바가 여기에 나타납니다.</p>
          <div class="empty-state-actions">
            <button id="words-empty-add" class="btn-primary" type="button">+ 첫 문장 기록하기</button>
            <button id="words-empty-sample" class="btn-outline" type="button">샘플로 체험해보기</button>
          </div>
        </div>
      `;
      const btn = document.getElementById('words-empty-add');
      if (btn) btn.addEventListener('click', () => openModal());
      const sampleBtn = document.getElementById('words-empty-sample');
      if (sampleBtn) sampleBtn.addEventListener('click', loadSampleQuotes);
      return;
    }

    wordsSubtitleEl.textContent =
      state.wordsMode === 'planets'
        ? `총 ${state.quotes.length}개 문장이 ${planets.length}개의 행성으로 묶였습니다. 행성이나 궤도의 문장 점을 눌러보세요.`
        : `총 ${state.quotes.length}개 문장에서 ${analysis.totalUnique}개의 고유 단어를 찾았습니다. 단어를 눌러 관련 문장을 확인해 보세요.`;

    const width = 460;
    const height = 340;
    let leftSvgHtml = '';

    if (state.wordsMode === 'planets') {
      const { positioned, links } = layoutPlanets(planets, width, height);
      const linksSvg = links
        .map(
          (l) =>
            `<line class="planet-link" x1="${l.a.x.toFixed(1)}" y1="${l.a.y.toFixed(1)}" x2="${l.b.x.toFixed(1)}" y2="${l.b.y.toFixed(1)}" />`
        )
        .join('');

      const planetsSvg = positioned
        .map((p) => {
          const isSel = state.selectedPlanetId === p.id;
          const isDim = state.selectedPlanetId && !isSel;
          const cls = ['planet-group', isSel ? 'is-selected' : '', isDim ? 'is-dimmed' : ''].join(' ').trim();

          const satsSvg = p.quotes
            .slice(0, 12)
            .map((q, sIdx) => {
              const total = Math.min(p.quotes.length, 12);
              const ang = (sIdx / total) * Math.PI * 2 - Math.PI / 2;
              const sx = p.x + Math.cos(ang) * p.orbitR;
              const sy = p.y + Math.sin(ang) * p.orbitR;
              const src = SOURCES[q.source] || SOURCES.etc;
              const preview = q.text.length > 28 ? `${q.text.slice(0, 28)}…` : q.text;
              return `
                <circle class="planet-satellite" data-sat-quote="${q.id}" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4" fill="${src.color}" stroke="#ffffff" stroke-width="1.2">
                  <title>${escapeHtml(preview)}</title>
                </circle>
              `;
            })
            .join('');

          return `
            <g class="${cls}" data-planet="${p.id}">
              <circle class="planet-orbit" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.orbitR.toFixed(1)}" />
              <circle class="planet-core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.coreR.toFixed(1)}" fill="var(--ink)" />
              <text class="planet-count" x="${p.x.toFixed(1)}" y="${(p.y + 3.5).toFixed(1)}" text-anchor="middle">${p.quotes.length}</text>
              <text class="planet-label" x="${p.x.toFixed(1)}" y="${(p.y + p.orbitR + 15).toFixed(1)}" text-anchor="middle">${escapeHtml(p.name)}</text>
              ${satsSvg}
            </g>
          `;
        })
        .join('');

      leftSvgHtml = `
        <svg class="constellation-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="행성 클러스터 지도">
          ${linksSvg}
          ${planetsSvg}
        </svg>
      `;
    } else {
      const selected = state.selectedWord;
      const { positioned, byWord } = layoutConstellation(analysis.nodes, analysis.edges, width, height);
      const neighbors = new Set();
      if (selected) {
        neighbors.add(selected);
        analysis.edges.forEach((e) => {
          if (e.source === selected) neighbors.add(e.target);
          if (e.target === selected) neighbors.add(e.source);
        });
      }

      const edgesSvg = analysis.edges
        .map((e) => {
          const a = byWord.get(e.source);
          const b = byWord.get(e.target);
          if (!a || !b) return '';
          const isHi = selected && (e.source === selected || e.target === selected);
          const isDim = selected && !isHi;
          const cls = ['graph-edge', isHi ? 'is-highlighted' : '', isDim ? 'is-dimmed' : ''].join(' ').trim();
          const sw = Math.min(2.6, 0.9 + e.weight * 0.5);
          return `<line class="${cls}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke-width="${sw}" />`;
        })
        .join('');

      const nodesSvg = positioned
        .map((n, idx) => {
          const isSel = selected === n.word;
          const isDim = selected && !neighbors.has(n.word);
          const isTop = idx < 3;
          const fill = isSel || isTop ? 'var(--ink)' : 'var(--bg)';
          const cls = ['graph-node', isSel ? 'is-selected' : '', isDim ? 'is-dimmed' : ''].join(' ').trim();
          return `
            <g class="${cls}" data-word="${escapeHtml(n.word)}" tabindex="0" role="button" aria-label="${escapeHtml(n.word)} (${n.count}회)">
              <circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${n.r.toFixed(1)}" fill="${fill}" stroke="var(--ink)" stroke-width="${isSel ? 2.5 : 1.5}" />
              <text x="${n.x.toFixed(1)}" y="${(n.y + n.r + 14).toFixed(1)}" text-anchor="middle">${escapeHtml(n.word)}</text>
            </g>
          `;
        })
        .join('');

      leftSvgHtml = `
        <svg class="constellation-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="단어 연결 그래프">
          ${edgesSvg}
          ${nodesSvg}
        </svg>
      `;
    }

    const topBars = analysis.ranked.slice(0, 12);
    const maxBarCount = Math.max(1, ...topBars.map((b) => b.count));
    const barsHtml = topBars
      .map((item, idx) => {
        const pct = Math.max(8, Math.round((item.count / maxBarCount) * 100));
        const isSel = state.selectedWord === item.word;
        return `
          <button type="button" class="keyword-bar-row ${isSel ? 'is-selected' : ''}" data-word="${escapeHtml(item.word)}">
            <span class="keyword-rank">${String(idx + 1).padStart(2, '0')}</span>
            <span class="keyword-word">${escapeHtml(item.word)}</span>
            <span class="keyword-track"><span class="keyword-fill" style="width:${pct}%"></span></span>
            <span class="keyword-count">${item.count}회</span>
          </button>
        `;
      })
      .join('');

    let matchesHtml = '';
    if (state.selectedPlanetId) {
      const planet = planets.find((p) => p.id === state.selectedPlanetId);
      if (planet) {
        const sorted = [...planet.quotes].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
        matchesHtml = `
          <div class="words-matches">
            <div class="words-matches-head">
              <h3 class="words-matches-title">🪐 ${escapeHtml(planet.name)} 행성 (${sorted.length})</h3>
            </div>
            <div class="archive-list">
              ${sorted.map(renderArchiveItemHtml).join('')}
            </div>
          </div>
        `;
      }
    } else if (state.selectedWord) {
      const targetEntry = analysis.ranked.find((r) => r.word === state.selectedWord);
      const idSet = new Set(targetEntry ? targetEntry.quoteIds : []);
      const matchedQuotes = state.quotes
        .filter((q) => idSet.has(q.id))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

      matchesHtml = `
        <div class="words-matches">
          <div class="words-matches-head">
            <h3 class="words-matches-title">“${escapeHtml(state.selectedWord)}”가 담긴 문장 (${matchedQuotes.length})</h3>
          </div>
          <div class="archive-list">
            ${matchedQuotes.map(renderArchiveItemHtml).join('')}
          </div>
        </div>
      `;
    }

    wordsContentEl.innerHTML = `
      <div class="words-grid">
        <div class="words-panel">
          <div class="words-panel-head">
            <div class="words-mode-switch">
              <button type="button" class="words-mode-btn ${state.wordsMode === 'planets' ? 'is-active' : ''}" data-wmode="planets">행성 지도</button>
              <button type="button" class="words-mode-btn ${state.wordsMode === 'constellation' ? 'is-active' : ''}" data-wmode="constellation">단어 별자리</button>
            </div>
            <span class="words-panel-meta">${state.wordsMode === 'planets' ? `행성 ${planets.length} · 경량 시맨틱` : `TOP ${analysis.nodes.length} · 연결 ${analysis.edges.length}`}</span>
          </div>
          <div class="constellation-wrap">
            ${leftSvgHtml}
          </div>
        </div>

        <div class="words-panel">
          <div class="words-panel-head">
            <h3 class="words-panel-title">키워드 순위</h3>
            <span class="words-panel-meta">TOP ${topBars.length}</span>
          </div>
          <div class="keyword-bars">
            ${barsHtml}
          </div>
        </div>
      </div>
      ${matchesHtml}
    `;

    wordsContentEl.querySelectorAll('[data-wmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.wordsMode = btn.dataset.wmode;
        renderWords();
      });
    });

    wordsContentEl.querySelectorAll('[data-sat-quote]').forEach((sat) => {
      sat.addEventListener('click', (e) => {
        e.stopPropagation();
        showQuoteById(sat.dataset.satQuote, true);
      });
    });

    wordsContentEl.querySelectorAll('[data-planet]').forEach((pg) => {
      pg.addEventListener('click', () => {
        const pid = pg.dataset.planet;
        state.selectedWord = null;
        state.selectedPlanetId = state.selectedPlanetId === pid ? null : pid;
        renderWords();
      });
    });

    wordsContentEl.querySelectorAll('[data-word]').forEach((el) => {
      const toggleWord = () => {
        const w = el.dataset.word;
        state.selectedPlanetId = null;
        state.selectedWord = state.selectedWord === w ? null : w;
        renderWords();
      };
      el.addEventListener('click', toggleWord);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleWord();
        }
      });
    });

    bindArchiveItemClicks(wordsContentEl);
  }

  // ===========================
  // RENDER: ARCHIVE LIST VIEW
  // ===========================
  function renderArchiveItemHtml(q) {
    const src = SOURCES[q.source] || SOURCES.etc;
    const lenMeta = LENGTH_META[getLengthCategory(q.text)];
    return `
      <button class="archive-item" type="button" data-quote-id="${q.id}">
        <p class="archive-item-text">${escapeHtml(stripHighlightSyntax(q.text))}</p>
        <div class="archive-item-meta">
          <span class="archive-item-left">
            <span class="source-dot" style="background:${src.color}"></span>
            <strong style="color:var(--ink)">${src.label}</strong>
            ${q.detail ? `<span>· ${escapeHtml(q.detail)}</span>` : ''}
            <span>· ${lenMeta.label}</span>
          </span>
          <span style="font-family:var(--font-mono)">${formatDisplayDate(q.date)}</span>
        </div>
      </button>
    `;
  }

  function bindArchiveItemClicks(container) {
    container.querySelectorAll('.archive-item[data-quote-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        showQuoteById(btn.dataset.quoteId, true);
      });
    });
  }

  function renderArchive() {
    if (clearSamplesBtnEl) {
      clearSamplesBtnEl.hidden = !state.quotes.some((q) => q.isSample);
    }
    // Source filter pills
    const srcPills = [
      `<button class="pill ${state.filterSource === 'all' ? 'is-active' : ''}" data-src="all" type="button">전체 매체</button>`,
      ...Object.values(SOURCES).map(
        (s) => `
          <button class="pill ${state.filterSource === s.id ? 'is-active' : ''}" data-src="${s.id}" type="button">
            <span class="source-dot" style="background:${s.color}"></span>${s.label}
          </button>
        `
      )
    ];
    sourceFiltersEl.innerHTML = srcPills.join('');
    sourceFiltersEl.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filterSource = btn.dataset.src;
        renderArchive();
      });
    });

    // Length filter pills
    const lenPills = [
      `<button class="pill ${state.filterLength === 'all' ? 'is-active' : ''}" data-len="all" type="button">전체 길이</button>`,
      ...Object.values(LENGTH_META).map(
        (l) => `
          <button class="pill ${state.filterLength === l.id ? 'is-active' : ''}" data-len="${l.id}" type="button">${l.label}</button>
        `
      )
    ];
    lengthFiltersEl.innerHTML = lenPills.join('');
    lengthFiltersEl.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filterLength = btn.dataset.len;
        renderArchive();
      });
    });

    // Filter & sort newest first
    const qLower = state.searchQuery.trim().toLowerCase();
    const filtered = state.quotes
      .filter((item) => {
        if (state.filterSource !== 'all' && item.source !== state.filterSource) return false;
        if (state.filterLength !== 'all' && getLengthCategory(item.text) !== state.filterLength) return false;
        if (qLower) {
          const haystack = `${item.text} ${item.detail || ''} ${(SOURCES[item.source] || SOURCES.etc).label}`.toLowerCase();
          if (!haystack.includes(qLower)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    if (filtered.length === 0) {
      archiveListEl.innerHTML = `<div class="empty-state" style="padding:48px 16px;"><p>조건에 맞는 문장이 없습니다.</p></div>`;
      return;
    }

    archiveListEl.innerHTML = filtered.map(renderArchiveItemHtml).join('');
    bindArchiveItemClicks(archiveListEl);
  }

  // ===========================
  // MODAL (ADD / EDIT)
  // ===========================
  function renderSourcePicker() {
    sourcePickerEl.innerHTML = Object.values(SOURCES)
      .map(
        (s) => `
          <button type="button" class="pill ${state.modalSource === s.id ? 'is-active' : ''}" data-pick="${s.id}">
            <span class="source-dot" style="background:${s.color}"></span>${s.label}
          </button>
        `
      )
      .join('');

    sourcePickerEl.querySelectorAll('.pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.modalSource = btn.dataset.pick;
        renderSourcePicker();
      });
    });
  }

  function autoResizeTextarea() {
    fieldTextEl.style.height = 'auto';
    const nextH = Math.min(400, Math.max(180, fieldTextEl.scrollHeight + 4));
    fieldTextEl.style.height = `${nextH}px`;
  }

  function updateLiveLengthBadge() {
    const text = fieldTextEl.value.trim();
    const len = stripHighlightSyntax(text).length;
    const cat = getLengthCategory(text);
    const meta = LENGTH_META[cat];
    liveLengthBadgeEl.textContent = len > 0 ? `${len}자 · ${meta.modeLabel}` : meta.modeLabel;
    autoResizeTextarea();
  }

  function detectSourceFromUrl(urlStr) {
    const u = urlStr.trim().toLowerCase();
    if (!u) return null;
    if (u.includes('youtube.com') || u.includes('youtu.be')) {
      // Try extracting timestamp (?t=123 or &t=1m20s)
      const match = u.match(/[?&]t=([0-9hms]+)/);
      let ts = '';
      if (match) {
        const raw = match[1];
        if (/^\d+$/.test(raw)) {
          const sec = parseInt(raw, 10);
          const m = Math.floor(sec / 60);
          const s = String(sec % 60).padStart(2, '0');
          ts = `${m}:${s}`;
        } else {
          ts = raw;
        }
      }
      return { source: 'youtube', hint: ts };
    }
    if (u.includes('instagram.com')) return { source: 'instagram', hint: '' };
    if (u.includes('threads.net') || u.includes('threads.com')) return { source: 'threads', hint: '' };
    if (u.includes('x.com') || u.includes('twitter.com')) return { source: 'x', hint: '' };
    if (u.startsWith('http://') || u.startsWith('https://')) return { source: 'web', hint: '' };
    return null;
  }

  function renderModalImagePreviews() {
    imageCountHintEl.textContent =
      state.modalImages.length > 0 ? `${state.modalImages.length}장 첨부됨 (자동 압축)` : '';
    modalImagePreviewsEl.innerHTML = state.modalImages
      .map(
        (img, i) => `
          <div class="preview-thumb">
            <img src="${img.dataUrl}" alt="미리보기" />
            <button type="button" class="preview-remove" data-remove-idx="${i}" aria-label="사진 제거">✕</button>
          </div>
        `
      )
      .join('');

    modalImagePreviewsEl.querySelectorAll('.preview-remove').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeIdx);
        state.modalImages.splice(idx, 1);
        renderModalImagePreviews();
      });
    });
  }

  async function addFilesToModal(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type && f.type.startsWith('image/'));
    if (files.length === 0) return;

    for (const file of files) {
      if (state.modalImages.length >= 8) {
        showToast('문장 하나당 최대 8장까지 첨부할 수 있습니다.');
        break;
      }
      try {
        const dataUrl = await compressImageFile(file);
        state.modalImages.push({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          dataUrl,
          isNew: true
        });
      } catch {
        showToast('이미지를 불러오지 못했습니다.');
      }
    }
    renderModalImagePreviews();
  }

  function openModal(quoteToEdit = null, presetDate = null) {
    if (quoteToEdit) {
      modalTitleEl.textContent = '문장 수정하기';
      submitLabelEl.textContent = '수정 완료';
      fieldIdEl.value = quoteToEdit.id;
      fieldTextEl.value = quoteToEdit.text;
      fieldUrlEl.value = quoteToEdit.url || '';
      fieldDetailEl.value = quoteToEdit.detail || '';
      fieldDateEl.value = quoteToEdit.date;
      state.modalSource = quoteToEdit.source || 'etc';
      state.modalImages = (quoteToEdit.imageIds || [])
        .map((id) => ({ id, dataUrl: imageCache.get(id), isNew: false }))
        .filter((item) => item.dataUrl);
    } else {
      modalTitleEl.textContent = '문장 기록하기';
      submitLabelEl.textContent = '저장하기';
      fieldIdEl.value = '';
      fieldTextEl.value = '';
      fieldUrlEl.value = '';
      fieldDetailEl.value = '';
      fieldDateEl.value = presetDate || formatDateISO(new Date());
      state.modalSource = 'youtube';
      state.modalImages = [];
    }
    fieldImagesEl.value = '';
    renderSourcePicker();
    renderModalImagePreviews();
    updateLiveLengthBadge();
    modalBackdropEl.hidden = false;
    autoResizeTextarea();
    setTimeout(() => fieldTextEl.focus(), 30);
  }

  function closeModal() {
    modalBackdropEl.hidden = true;
  }

  // ===========================
  // PNG POSTER EXPORT (1:1 / 9:16)
  // ===========================
  function wrapPosterText(ctx, text, maxWidth) {
    const paragraphs = text.split('\n');
    const lines = [];
    for (const para of paragraphs) {
      if (!para.trim()) {
        lines.push('');
        continue;
      }
      const tokens = para.match(/\S+\s*/g) || [para];
      let current = '';
      for (const token of tokens) {
        const test = current + token;
        if (ctx.measureText(test.trimEnd()).width <= maxWidth) {
          current = test;
          continue;
        }
        if (current.trimEnd()) {
          lines.push(current.trimEnd());
          current = '';
        }
        // If a single token itself is wider than maxWidth, split by character
        if (ctx.measureText(token.trimEnd()).width > maxWidth) {
          for (const ch of token) {
            if (ctx.measureText(current + ch).width > maxWidth && current) {
              lines.push(current);
              current = ch === ' ' ? '' : ch;
            } else {
              current += ch;
            }
          }
        } else {
          current = token;
        }
      }
      if (current.trimEnd()) lines.push(current.trimEnd());
    }
    return lines;
  }

  function exportQuotePoster(quote, ratio = 'square') {
    const isStory = ratio === 'story';
    const W = 1080;
    const H = isStory ? 1920 : 1080;
    const isDark = document.documentElement.dataset.theme === 'dark';

    const bg = isDark ? '#0f0f11' : '#ffffff';
    const ink = isDark ? '#f4f4f6' : '#111111';
    const muted = isDark ? '#8a8a93' : '#71717a';
    const border = isDark ? '#27272d' : '#e5e5e8';

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const padX = 108;
    const padY = isStory ? 180 : 112;
    const contentW = W - padX * 2;
    const src = SOURCES[quote.source] || SOURCES.etc;
    const lenType = getLengthCategory(quote.text);
    const cleanText = stripHighlightSyntax(quote.text).trim();

    // Top metadata (crisp English editorial label)
    const posterLabels = {
      short: 'ONE-LINE · POSTER',
      medium: 'SHORT NOTE · CITATION',
      long: 'LONG NOTE · EDITORIAL'
    };
    ctx.fillStyle = muted;
    ctx.font = '500 22px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillText(posterLabels[lenType] || 'NOTE · ARCHIVE', padX, padY);
    const dateText = formatDisplayDate(quote.date);
    ctx.fillText(dateText, W - padX - ctx.measureText(dateText).width, padY);

    // Auto-fit font sizing so long quotes don't clip
    let fontSize = lenType === 'short' ? 68 : lenType === 'medium' ? 44 : 34;
    const minFontSize = isStory ? 22 : 20;
    const lineRatio = lenType === 'short' ? 1.44 : lenType === 'medium' ? 1.62 : 1.72;
    const fontWeight = lenType === 'short' ? '700' : lenType === 'medium' ? '500' : '400';
    const textX = lenType === 'medium' ? padX + 36 : padX;
    const maxTextW = lenType === 'medium' ? contentW - 36 : contentW;

    const topSafeY = padY + 92;
    const bottomSafeY = H - padY - 110;
    const availH = bottomSafeY - topSafeY;

    let lines = [];
    let lineHeight = Math.round(fontSize * lineRatio);

    while (fontSize >= minFontSize) {
      lineHeight = Math.round(fontSize * lineRatio);
      ctx.font = `${fontWeight} ${fontSize}px "Pretendard Variable", "Pretendard", -apple-system, "Malgun Gothic", sans-serif`;
      lines = wrapPosterText(ctx, cleanText, maxTextW);
      if (lines.length * lineHeight <= availH) break;
      fontSize -= 2;
    }

    const maxVisibleLines = Math.max(1, Math.floor(availH / lineHeight));
    const visibleLines = lines.slice(0, maxVisibleLines);
    if (lines.length > maxVisibleLines) {
      visibleLines[visibleLines.length - 1] = `${visibleLines[visibleLines.length - 1].slice(0, -1)}…`;
    }

    const totalTextH = visibleLines.length * lineHeight;
    const startY = Math.round(topSafeY + (availH - totalTextH) / 2 + fontSize * 0.82);

    // Medium vertical accent bar
    if (lenType === 'medium') {
      ctx.fillStyle = src.color;
      ctx.fillRect(padX, startY - fontSize + 6, 8, totalTextH - (lineHeight - fontSize) + 12);
    }

    // Long top hairline
    if (lenType === 'long') {
      ctx.fillStyle = ink;
      ctx.fillRect(padX, startY - fontSize - 32, contentW, 2);
    }

    ctx.fillStyle = ink;
    visibleLines.forEach((line, i) => {
      ctx.fillText(line, textX, startY + i * lineHeight);
    });

    // Bottom footer hairline + source dot + ECHO.
    const footerY = H - padY;
    ctx.fillStyle = border;
    ctx.fillRect(padX, footerY - 64, contentW, 2);

    ctx.fillStyle = src.color;
    ctx.beginPath();
    ctx.arc(padX + 10, footerY - 8, 9, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = ink;
    ctx.font = '600 28px "Pretendard Variable", "Pretendard", -apple-system, sans-serif';
    ctx.fillText(src.label, padX + 32, footerY);

    if (quote.detail) {
      const srcW = ctx.measureText(src.label).width;
      ctx.fillStyle = muted;
      ctx.font = '400 26px "Pretendard Variable", "Pretendard", -apple-system, sans-serif';
      const detailStr = ` · ${quote.detail}`;
      ctx.fillText(detailStr.slice(0, 28), padX + 36 + srcW, footerY);
    }

    ctx.fillStyle = ink;
    ctx.font = '800 30px -apple-system, BlinkMacSystemFont, sans-serif';
    const brand = 'ECHO.';
    ctx.fillText(brand, W - padX - ctx.measureText(brand).width, footerY);

    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `echo-${ratio}-${quote.date}.png`;
    a.click();
    showToast(`${isStory ? '9:16 스토리' : '1:1 포스터'} PNG를 저장했습니다.`);
  }

  // ===========================
  // EVENTS
  // ===========================
  document.getElementById('brand-btn').addEventListener('click', () => {
    switchView('today');
    renderToday();
  });

  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchView(tab.dataset.view));
  });

  document.getElementById('open-add-btn').addEventListener('click', () => openModal());
  themeToggleBtnEl.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    showToast(next === 'dark' ? '다크 모드로 전환했습니다.' : '라이트 모드로 전환했습니다.');
  });

  wrapHighlightBtnEl.addEventListener('click', () => {
    const start = fieldTextEl.selectionStart;
    const end = fieldTextEl.selectionEnd;
    const val = fieldTextEl.value;
    if (start !== end) {
      const selected = val.slice(start, end);
      fieldTextEl.value = `${val.slice(0, start)}==${selected}==${val.slice(end)}`;
      fieldTextEl.focus();
      fieldTextEl.setSelectionRange(start + 2, end + 2);
    } else {
      const placeholder = '강조할 문장';
      fieldTextEl.value = `${val.slice(0, start)}==${placeholder}==${val.slice(end)}`;
      fieldTextEl.focus();
      fieldTextEl.setSelectionRange(start + 2, start + 2 + placeholder.length);
    }
    updateLiveLengthBadge();
  });

  posterBtnEl.addEventListener('click', (e) => {
    e.stopPropagation();
    posterMenuEl.hidden = !posterMenuEl.hidden;
  });

  posterMenuEl.querySelectorAll('.poster-menu-item').forEach((item) => {
    item.addEventListener('click', () => {
      posterMenuEl.hidden = true;
      const q = state.quotes.find((x) => x.id === state.currentQuoteId);
      if (q) exportQuotePoster(q, item.dataset.ratio);
    });
  });

  document.addEventListener('click', (e) => {
    if (!posterMenuEl.hidden && !posterMenuEl.contains(e.target) && e.target !== posterBtnEl) {
      posterMenuEl.hidden = true;
    }
  });
  wordsClearBtn.addEventListener('click', () => {
    state.selectedWord = null;
    state.selectedPlanetId = null;
    renderWords();
  });
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-cancel').addEventListener('click', closeModal);
  modalBackdropEl.addEventListener('click', (e) => {
    if (e.target === modalBackdropEl) closeModal();
  });

  fieldTextEl.addEventListener('input', updateLiveLengthBadge);
  fieldUrlEl.addEventListener('input', () => {
    const detected = detectSourceFromUrl(fieldUrlEl.value);
    if (detected) {
      state.modalSource = detected.source;
      renderSourcePicker();
      if (detected.hint && !fieldDetailEl.value.trim()) {
        fieldDetailEl.value = detected.hint;
      }
    }
  });

  fieldImagesEl.addEventListener('change', () => {
    addFilesToModal(fieldImagesEl.files);
    fieldImagesEl.value = '';
  });

  imageDropzoneEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    imageDropzoneEl.classList.add('is-dragover');
  });

  imageDropzoneEl.addEventListener('dragleave', () => {
    imageDropzoneEl.classList.remove('is-dragover');
  });

  imageDropzoneEl.addEventListener('drop', (e) => {
    e.preventDefault();
    imageDropzoneEl.classList.remove('is-dragover');
    addFilesToModal(e.dataTransfer?.files);
  });

  document.addEventListener('paste', (e) => {
    if (modalBackdropEl.hidden) return;
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.type && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (imageFiles.length > 0) {
      addFilesToModal(imageFiles);
      showToast('클립보드 이미지를 첨부했습니다.');
    }
  });

  document.getElementById('lightbox-close').addEventListener('click', closeLightbox);
  lightboxEl.addEventListener('click', (e) => {
    if (e.target === lightboxEl) closeLightbox();
  });

  quoteFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = fieldTextEl.value.trim();
    if (!text) return;

    // Persist newly added compressed images to IndexedDB
    for (const img of state.modalImages) {
      if (img.isNew) {
        await saveImageToDb(img.id, img.dataUrl);
      }
    }
    const imageIds = state.modalImages.map((img) => img.id);

    const existingId = fieldIdEl.value;
    const payload = {
      text,
      source: state.modalSource,
      detail: fieldDetailEl.value.trim(),
      url: fieldUrlEl.value.trim(),
      date: fieldDateEl.value || formatDateISO(new Date()),
      imageIds
    };

    if (existingId) {
      const idx = state.quotes.findIndex((q) => q.id === existingId);
      if (idx !== -1) {
        const prevIds = state.quotes[idx].imageIds || [];
        const removedIds = prevIds.filter((id) => !imageIds.includes(id));
        if (removedIds.length > 0) deleteImagesFromDb(removedIds);

        state.quotes[idx] = { ...state.quotes[idx], ...payload };
        saveQuotes(state.quotes);
        state.currentQuoteId = existingId;
        showToast('문장을 수정했습니다.');
      }
    } else {
      const newQuote = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ...payload,
        revisits: 1,
        lastSeenAt: Date.now()
      };
      state.quotes.unshift(newQuote);
      saveQuotes(state.quotes);
      state.currentQuoteId = newQuote.id;
      showToast('새 문장을 기록했습니다.');
    }

    closeModal();
    renderHeaderCount();
    if (state.view === 'today') renderToday();
    if (state.view === 'calendar') renderCalendar();
    if (state.view === 'words') renderWords();
    if (state.view === 'archive') renderArchive();
  });

  // Today actions
  function handleShuffle() {
    const next = pickRandomQuote(state.currentQuoteId);
    if (!next) return;
    state.currentQuoteId = next.id;
    markQuoteSeen(next);
    renderToday();
  }

  document.getElementById('shuffle-btn').addEventListener('click', handleShuffle);

  document.getElementById('copy-btn').addEventListener('click', async () => {
    const q = state.quotes.find((item) => item.id === state.currentQuoteId);
    if (!q) return;
    try {
      await navigator.clipboard.writeText(stripHighlightSyntax(q.text));
      showToast('문장을 복사했습니다.');
    } catch {
      showToast('복사에 실패했습니다.');
    }
  });

  document.getElementById('edit-current-btn').addEventListener('click', () => {
    const q = state.quotes.find((item) => item.id === state.currentQuoteId);
    if (q) openModal(q);
  });

  document.getElementById('delete-current-btn').addEventListener('click', () => {
    const q = state.quotes.find((item) => item.id === state.currentQuoteId);
    if (!q) return;
    if (!confirm('이 문장을 삭제할까요?')) return;
    if (q.imageIds && q.imageIds.length > 0) deleteImagesFromDb(q.imageIds);
    state.quotes = state.quotes.filter((item) => item.id !== q.id);
    saveQuotes(state.quotes);
    const next = pickRandomQuote();
    state.currentQuoteId = next ? next.id : null;
    renderToday();
    showToast('문장을 삭제했습니다.');
  });

  // Calendar nav
  document.getElementById('cal-prev').addEventListener('click', () => {
    state.calMonth -= 1;
    if (state.calMonth < 0) {
      state.calMonth = 11;
      state.calYear -= 1;
    }
    renderCalendar();
  });

  document.getElementById('cal-next').addEventListener('click', () => {
    state.calMonth += 1;
    if (state.calMonth > 11) {
      state.calMonth = 0;
      state.calYear += 1;
    }
    renderCalendar();
  });

  document.getElementById('cal-today').addEventListener('click', () => {
    const now = new Date();
    state.calYear = now.getFullYear();
    state.calMonth = now.getMonth();
    state.selectedDate = formatDateISO(now);
    renderCalendar();
  });

  // Archive search & backup
  archiveSearchEl.addEventListener('input', () => {
    state.searchQuery = archiveSearchEl.value;
    renderArchive();
  });

  if (clearSamplesBtnEl) {
    clearSamplesBtnEl.addEventListener('click', () => {
      const before = state.quotes.length;
      state.quotes = state.quotes.filter((q) => !q.isSample);
      const removed = before - state.quotes.length;
      if (removed === 0) return;
      saveQuotes(state.quotes);
      if (!state.quotes.some((q) => q.id === state.currentQuoteId)) {
        const next = pickRandomQuote();
        state.currentQuoteId = next ? next.id : null;
      }
      renderHeaderCount();
      renderArchive();
      showToast(`샘플 문장 ${removed}개를 비웠습니다.`);
    });
  }

  document.getElementById('export-btn').addEventListener('click', async () => {
    await hydrateImageCache(state.quotes);
    const images = {};
    state.quotes.forEach((q) => {
      (q.imageIds || []).forEach((id) => {
        const dataUrl = imageCache.get(id);
        if (dataUrl) images[id] = dataUrl;
      });
    });

    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      quotes: state.quotes,
      images
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `echo-archive-${formatDateISO(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);

    const imgCount = Object.keys(images).length;
    showToast(
      imgCount > 0
        ? `문장 ${state.quotes.length}개 · 사진 ${imgCount}장을 백업했습니다.`
        : `문장 ${state.quotes.length}개를 JSON으로 내보냈습니다.`
    );
  });

  document.getElementById('import-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        let importedQuotes = [];
        let importedImages = {};

        if (Array.isArray(parsed)) {
          // Legacy v1 backup (quotes array only)
          importedQuotes = parsed;
        } else if (parsed && Array.isArray(parsed.quotes)) {
          // v2 backup (quotes + images)
          importedQuotes = parsed.quotes;
          if (parsed.images && typeof parsed.images === 'object') {
            importedImages = parsed.images;
          }
        } else {
          throw new Error('Invalid');
        }

        // Restore images into IndexedDB
        const imageEntries = Object.entries(importedImages).filter(
          ([id, dataUrl]) => id && typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')
        );
        for (const [id, dataUrl] of imageEntries) {
          await saveImageToDb(id, dataUrl);
        }

        const existingIds = new Set(state.quotes.map((q) => q.id));
        const added = importedQuotes.filter((q) => q && q.text && !existingIds.has(q.id));
        state.quotes = [...added, ...state.quotes];
        saveQuotes(state.quotes);

        if (!state.currentQuoteId && state.quotes.length > 0) {
          state.currentQuoteId = state.quotes[0].id;
        }

        renderHeaderCount();
        renderArchive();
        if (state.view === 'today') renderToday();
        if (state.view === 'calendar') renderCalendar();
        if (state.view === 'words') renderWords();

        showToast(
          imageEntries.length > 0
            ? `문장 ${added.length}개 · 사진 ${imageEntries.length}장을 복원했습니다.`
            : `문장 ${added.length}개를 가져왔습니다.`
        );
      } catch {
        showToast('올바른 JSON 백업 파일이 아닙니다.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (!lightboxEl.hidden) {
      if (e.key === 'Escape') closeLightbox();
      return;
    }
    const isModalOpen = !modalBackdropEl.hidden;
    if (isModalOpen) {
      if (e.key === 'Escape') closeModal();
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        quoteFormEl.requestSubmit();
      }
      return;
    }

    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Space' && state.view === 'today') {
      e.preventDefault();
      handleShuffle();
    } else if (e.key.toLowerCase() === 'n') {
      e.preventDefault();
      openModal();
    }
  });

  // Register Service Worker for PWA
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
    });
  }

  // Initial launch: pick a random quote to resurface & hydrate cached images
  const initial = pickRandomQuote();
  if (initial) {
    state.currentQuoteId = initial.id;
    markQuoteSeen(initial);
  }
  renderToday();
  hydrateImageCache(state.quotes).then(() => {
    if (state.view === 'today') renderToday();
    if (state.view === 'calendar') renderCalendar();
  });
})();
