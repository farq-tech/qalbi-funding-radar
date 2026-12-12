// Injected into every page of the recording: a visible cursor, a highlight frame, a caption card and a chapter card.
// They sit above the real interface and never change it.
(() => {
  const CSS = `
  #wt-cursor{position:fixed;z-index:2147483647;width:30px;height:30px;pointer-events:none;transition:transform .08s linear;left:0;top:0}
  #wt-cursor svg{filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
  #wt-ripple{position:fixed;z-index:2147483646;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:3px solid #e8735a;pointer-events:none;opacity:0}
  #wt-ripple.go{animation:wtr .55s ease-out}
  @keyframes wtr{0%{opacity:.95;transform:scale(.3)}100%{opacity:0;transform:scale(1.6)}}
  #wt-hl{position:fixed;z-index:2147483645;pointer-events:none;border:3px solid #e8735a;border-radius:14px;box-shadow:0 0 0 6px rgba(232,115,90,.22),0 0 0 9999px rgba(10,40,38,.18);opacity:0;transition:all .45s cubic-bezier(.2,.8,.2,1)}
  #wt-cap{position:fixed;z-index:2147483644;left:28px;bottom:28px;max-width:430px;direction:rtl;background:rgba(10,56,52,.94);color:#fff;border-radius:16px;padding:16px 20px 16px 20px;font:600 19px/1.6 inherit;box-shadow:0 10px 30px rgba(0,0,0,.25);opacity:0;transform:translateY(12px);transition:all .4s ease}
  #wt-cap.on{opacity:1;transform:none}
  #wt-cap small{display:block;font-weight:500;font-size:13px;color:#9fd8cf;margin-bottom:4px;letter-spacing:.2px}
  #wt-card{position:fixed;inset:0;z-index:2147483643;display:flex;flex-direction:column;align-items:center;justify-content:center;direction:rtl;background:linear-gradient(135deg,#127a72,#0a4a45);color:#fff;opacity:0;pointer-events:none;transition:opacity .6s ease;font-family:inherit}
  #wt-card.on{opacity:1}
  #wt-card .k{font-size:22px;color:#f3b4a5;font-weight:600;margin-bottom:14px}
  #wt-card .t{font-size:58px;font-weight:800;margin-bottom:14px;text-align:center;max-width:80%}
  #wt-card .s{font-size:24px;color:#d6efeb;max-width:60%;text-align:center;line-height:1.7}
  #wt-card .bar{width:90px;height:5px;border-radius:3px;background:#e8735a;margin:22px 0 0}
  #wt-badge{position:fixed;z-index:2147483642;top:12px;left:50%;transform:translateX(-50%);direction:rtl;background:#fff4e5;color:#8a5a12;border:1px solid #f0d3a6;border-radius:999px;padding:4px 14px;font:600 13px/1.6 inherit;pointer-events:none}
  `;
  const ARROW = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 2l15 9.5-6.6 1.3L9.6 19z" fill="#fff" stroke="#14302d" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  function mount() {
    if (document.getElementById('wt-cursor') || !document.body) return;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const font = getComputedStyle(document.body).fontFamily;
    const mk = (id, html = '') => { const e = document.createElement('div'); e.id = id; e.innerHTML = html; e.style.fontFamily = font; document.body.appendChild(e); return e; };
    const cur = mk('wt-cursor', ARROW); mk('wt-ripple'); mk('wt-hl'); mk('wt-cap'); mk('wt-card');
    mk('wt-badge', 'نسخة تدريبية · بيانات تجريبية');
    const pos = JSON.parse(sessionStorage.getItem('wt-pos') || '[960,540]');
    cur.style.transform = `translate(${pos[0]}px,${pos[1]}px)`;
    document.addEventListener('mousemove', e => { cur.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; sessionStorage.setItem('wt-pos', JSON.stringify([e.clientX, e.clientY])); }, true);
    document.addEventListener('mousedown', e => { const r = document.getElementById('wt-ripple'); r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go'); }, true);
  }
  window.__wt = {
    hl(rect) { const h = document.getElementById('wt-hl'); if (!h) return; if (!rect) { h.style.opacity = 0; return; } const p = 8; Object.assign(h.style, { left: rect.x - p + 'px', top: rect.y - p + 'px', width: rect.width + 2 * p + 'px', height: rect.height + 2 * p + 'px', opacity: 1 }); },
    cap(text, kicker) { const c = document.getElementById('wt-cap'); if (!c) return; if (!text) { c.classList.remove('on'); return; } c.innerHTML = (kicker ? `<small>${kicker}</small>` : '') + text; c.classList.add('on'); },
    card(k, t, s) { const c = document.getElementById('wt-card'); if (!c) return; if (!t) { c.classList.remove('on'); return; } c.innerHTML = `<div class="k">${k || ''}</div><div class="t">${t}</div>${s ? `<div class="s">${s}</div>` : ''}<div class="bar"></div>`; c.classList.add('on'); },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  new MutationObserver(() => mount()).observe(document.documentElement, { childList: true, subtree: false });
})();
