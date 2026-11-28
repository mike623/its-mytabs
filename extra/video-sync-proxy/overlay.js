(() => {
  if (window.__mytabsVideoOverlayLoaded) return;
  window.__mytabsVideoOverlayLoaded = true;

  const SIZES = [220, 300, 380];
  let sizeIdx = 0;
  let collapsed = false;
  let currentTabId = null;
  let videoMap = {};

  const box = document.createElement('div');
  box.id = 'mytabs-float-video';
  Object.assign(box.style, {
    position: 'fixed',
    top: '68px',
    right: '16px',
    width: SIZES[sizeIdx] + 'px',
    maxWidth: 'calc(100vw - 24px)',
    zIndex: '9999',
    background: '#161b22',
    color: '#e6edf3',
    border: '1px solid rgba(255,255,255,0.18)',
    borderRadius: '10px',
    boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
    overflow: 'hidden',
    display: 'none',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    fontSize: '12px',
    userSelect: 'none'
  });

  const bar = document.createElement('div');
  Object.assign(bar.style, {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    padding: '5px 6px',
    background: '#21262d',
    cursor: 'grab',
    touchAction: 'none'
  });

  const label = document.createElement('span');
  Object.assign(label.style, {
    flex: '1',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontWeight: '600'
  });

  const mkBtn = (txt, title, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = txt;
    b.title = title;
    Object.assign(b.style, {
      background: '#30363d',
      color: '#e6edf3',
      border: 'none',
      borderRadius: '4px',
      padding: '2px 6px',
      cursor: 'pointer',
      fontSize: '11px'
    });
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  };

  const vid = document.createElement('video');
  vid.controls = true;
  vid.loop = true;
  vid.playsInline = true;
  vid.preload = 'metadata';
  Object.assign(vid.style, {
    display: 'block',
    width: '100%',
    maxHeight: '55vh',
    background: '#000'
  });

  const setRate = (r) => { vid.playbackRate = r; };
  const btnHalf = mkBtn('.5x', 'Half speed', () => setRate(0.5));
  const btnSlow = mkBtn('.75x', '75% speed', () => setRate(0.75));
  const btnNorm = mkBtn('1x', 'Normal speed', () => setRate(1));
  const btnSize = mkBtn('↔', 'Cycle width', () => {
    sizeIdx = (sizeIdx + 1) % SIZES.length;
    box.style.width = SIZES[sizeIdx] + 'px';
  });
  const btnToggle = mkBtn('−', 'Collapse/expand', () => {
    collapsed = !collapsed;
    vid.style.display = collapsed ? 'none' : 'block';
    btnToggle.textContent = collapsed ? '+' : '−';
  });

  bar.append(label, btnHalf, btnSlow, btnNorm, btnSize, btnToggle);
  box.append(bar, vid);
  document.body.appendChild(box);

  let dragging = false, startX = 0, startY = 0, origRight = 16, origTop = 68;
  bar.addEventListener('pointerdown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    dragging = true;
    bar.style.cursor = 'grabbing';
    startX = e.clientX;
    startY = e.clientY;
    const rect = box.getBoundingClientRect();
    origTop = rect.top;
    origRight = window.innerWidth - rect.right;
    if (bar.setPointerCapture) bar.setPointerCapture(e.pointerId);
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    box.style.top = Math.max(8, origTop + (e.clientY - startY)) + 'px';
    box.style.right = Math.max(8, origRight - (e.clientX - startX)) + 'px';
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    bar.style.cursor = 'grab';
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  async function refreshMap() {
    try {
      const res = await fetch('/__videos.json', { cache: 'no-store' });
      if (res.ok) videoMap = await res.json();
    } catch {}
  }

  function syncRoute() {
    const m = location.pathname.match(/^\/tab\/(\d+)$/);
    const tabId = m ? m[1] : null;
    if (tabId === currentTabId) return;
    currentTabId = tabId;
    const entry = tabId && videoMap[tabId];
    if (!entry) {
      vid.pause();
      vid.removeAttribute('src');
      vid.load();
      box.style.display = 'none';
      return;
    }
    label.textContent = entry.title || ('Video #' + tabId);
    vid.src = '/__video/' + encodeURIComponent(tabId);
    vid.style.display = collapsed ? 'none' : 'block';
    box.style.display = 'block';
  }

  refreshMap().then(() => {
    syncRoute();
    setInterval(syncRoute, 300);
  });
})();
