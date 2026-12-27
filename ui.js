// ===== Shared interface layer: charts, sparklines, the live board, the command palette =====
//
// Loaded after predictions.js by both pages. Everything here builds on payloads the feed
// engine already fetched and judged; nothing here decides whether a feed is fresh. A
// stale feed gets no number on the live board, the same rule the cards follow.
//
// Charts are returned as HTML strings (the renderers build strings, and
// tools/render_check.mjs runs them without a DOM) and made interactive by ONE delegated
// listener below, so a chart injected later by any renderer needs no wiring of its own.

(function () {
    const P = window.Predictions;
    const esc = P.esc;
    // Categorical series colors, in fixed order, stepped for this dark surface and checked
    // with the dataviz palette validator (worst adjacent colorblind dE 10.5, all >= 3:1).
    const SERIES = ['#3987e5', '#d95926', '#199e70', '#c98500'];
    const REF = '#8b93a1';          // a reference line (SPY) is context, not a series
    const FMT = {
        pct: v => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`,
        rate: v => `${(v * 100).toFixed(0)}%`,
        usd: v => `${v < 0 ? '−' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`,
        num: v => (Math.abs(v) < 100 ? +v.toFixed(2) : Math.round(v)).toLocaleString('en-US'),
    };

    // ---- sparkline: shape only, no axes; the number beside it carries the value ----
    function spark(vals, w = 120, h = 32) {
        const v = (vals || []).map(Number).filter(Number.isFinite);
        if (v.length < 2) return '';
        const lo = Math.min(...v), hi = Math.max(...v), span = (hi - lo) || 1;
        const x = i => 2 + i * (w - 4) / (v.length - 1);
        const y = a => 3 + (hi - a) * (h - 6) / span;
        const d = v.map((a, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(a).toFixed(1)}`).join('');
        const cls = v[v.length - 1] >= v[0] ? 'up' : 'down';
        return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">`
            + `<path d="${d}"/><circle cx="${x(v.length - 1).toFixed(1)}" cy="${y(v[v.length - 1]).toFixed(1)}" r="2.2"/></svg>`;
    }

    // ---- line chart with a crosshair readout ----
    // opts: { labels: [x labels], series: [{ name, values }], fmt: 'pct'|'rate'|'usd',
    //         ref: { name, end } (straight dashed line from 0 to `end`), zero: bool,
    //         title (accessible name), note (caption),
    //         size: [W, H] and range: [lo, hi] for small multiples on one y scale }
    function chart(opts) {
        const { labels, series } = opts;
        const fmt = FMT[opts.fmt || 'pct'];
        const n = labels.length;
        if (n < 2) return '';
        const [W, H] = opts.size || [720, 240], L = 52, R = 16, T = 12, B = 26;
        const all = series.flatMap(s => s.values).filter(Number.isFinite)
            .concat(opts.zero === false ? [] : [0], opts.ref ? [opts.ref.end] : [], opts.range || []);
        let lo = Math.min(...all), hi = Math.max(...all);
        const pad = ((hi - lo) || Math.abs(hi) || 1) * 0.1;
        lo -= pad; hi += pad;
        const x = i => L + i * (W - L - R) / (n - 1);
        const y = v => T + (hi - v) * (H - T - B) / (hi - lo);
        // A tick that would print on top of the zero line's label gives way to it.
        const zero = lo < 0 && hi > 0;
        const ticks = [hi - pad, (hi + lo) / 2, lo + pad].filter(v => !zero || Math.abs(y(v) - y(0)) >= 36).concat(zero ? [0] : []);
        const grid = ticks.map(v => `<line class="ich-grid${v === 0 ? ' zero' : ''}" x1="${L}" x2="${W - R}" `
            + `y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="ich-tick ich-ytick" x="${L - 8}" `
            + `y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end">${esc(fmt(v))}</text>`).join('');
        const lines = series.map((s, k) => {
            const d = s.values.map((v, i) => Number.isFinite(v)
                ? `${i && Number.isFinite(s.values[i - 1]) ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}` : '').join('');
            return `<path class="ich-line" d="${d}" stroke="${SERIES[k % SERIES.length]}"/>`;
        }).join('');
        const ref = opts.ref ? `<line class="ich-ref" x1="${x(0)}" y1="${y(0).toFixed(1)}" x2="${x(n - 1)}" `
            + `y2="${y(opts.ref.end).toFixed(1)}"/>` : '';
        const key = (color, name, value, dashed) => `<span class="ich-key"><i class="${dashed ? 'dashed' : ''}" `
            + `style="--c:${color}"></i>${esc(name)} <b>${esc(value)}</b></span>`;
        const legend = series.map((s, k) => key(SERIES[k % SERIES.length], s.name,
            fmt(s.values.filter(Number.isFinite).pop()))).join('')
            + (opts.ref ? key(REF, opts.ref.name, fmt(opts.ref.end), true) : '');
        const data = { labels, fmt: opts.fmt || 'pct', geo: [W, L, R],
                       series: series.map((s, k) => ({ name: s.name, color: SERIES[k % SERIES.length], values: s.values,
                                                       y: s.values.map(v => Number.isFinite(v) ? +y(v).toFixed(1) : null) })) };
        const table = `<details class="chart-table"><summary>Chart data as a table</summary><div class="ich-table"><table>`
            + `<tr><th></th>${series.map(s => `<th>${esc(s.name)}</th>`).join('')}</tr>`
            + labels.map((lab, i) => `<tr><td>${esc(lab)}</td>${series.map(s =>
                `<td>${Number.isFinite(s.values[i]) ? esc(fmt(s.values[i])) : ''}</td>`).join('')}</tr>`).join('')
            + `</table></div></details>`;
        return `<figure class="ichart" data-chart="${esc(JSON.stringify(data))}">
            <div class="ich-legend">${legend}</div>
            <div class="ich-plot">
                <svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(opts.title || 'Line chart')}">
                    ${grid}${ref}${lines}
                    <line class="ich-cross" y1="${T}" y2="${H - B}" x1="-9" x2="-9"/>
                    <g class="ich-dots"></g>
                    <text class="ich-tick" x="${L}" y="${H - 7}">${esc(labels[0])}</text>
                    <text class="ich-tick" x="${W - R}" y="${H - 7}" text-anchor="end">${esc(labels[n - 1])}</text>
                </svg>
                <div class="ich-tip" hidden></div>
            </div>
            ${opts.note ? `<figcaption class="chart-note">${esc(opts.note)}</figcaption>` : ''}
            ${table}
        </figure>`;
    }

    // One readout for every chart on the page: the crosshair snaps to the nearest x and
    // the tooltip lists every series there. Arrow keys do the same from the keyboard.
    function readout(svg, i) {
        const fig = svg.closest('.ichart');
        const d = fig._d || (fig._d = JSON.parse(fig.dataset.chart));
        const [W, L, R] = d.geo;
        i = Math.max(0, Math.min(d.labels.length - 1, i));
        fig._i = i;
        const px = L + i * (W - L - R) / (d.labels.length - 1);
        const cross = svg.querySelector('.ich-cross');
        cross.setAttribute('x1', px); cross.setAttribute('x2', px);
        svg.querySelector('.ich-dots').innerHTML = d.series.map(s => s.y[i] == null ? ''
            : `<circle cx="${px}" cy="${s.y[i]}" r="4" fill="${s.color}"/>`).join('');
        const tip = fig.querySelector('.ich-tip');
        tip.hidden = false;
        tip.replaceChildren();
        const head = document.createElement('div');
        head.className = 'ich-tip-x';
        head.textContent = d.labels[i];
        tip.appendChild(head);
        d.series.forEach(s => {
            if (!Number.isFinite(s.values[i])) return;
            const row = document.createElement('div'), sw = document.createElement('i'),
                  val = document.createElement('b'), name = document.createElement('span');
            sw.style.setProperty('--c', s.color);
            val.textContent = FMT[d.fmt](s.values[i]);
            name.textContent = s.name;
            row.append(sw, val, name);
            tip.appendChild(row);
        });
        const frac = px / W;
        tip.style.left = `${frac * 100}%`;
        tip.classList.toggle('flip', frac > 0.62);
    }
    function clear(svg) {
        const fig = svg.closest('.ichart');
        fig.querySelector('.ich-tip').hidden = true;
        svg.querySelector('.ich-dots').innerHTML = '';
        const c = svg.querySelector('.ich-cross');
        c.setAttribute('x1', -9); c.setAttribute('x2', -9);
    }
    const chartSvg = e => e.target.closest && e.target.closest('.ichart svg');
    document.addEventListener('pointermove', e => {
        const svg = chartSvg(e);
        if (!svg) return;
        const fig = svg.closest('.ichart');
        const d = fig._d || (fig._d = JSON.parse(fig.dataset.chart));
        const box = svg.getBoundingClientRect(), [W, L, R] = d.geo;
        const vx = (e.clientX - box.left) / box.width * W;
        readout(svg, Math.round((vx - L) / (W - L - R) * (d.labels.length - 1)));
    });
    document.addEventListener('pointerout', e => { const s = chartSvg(e); if (s && !s.contains(e.relatedTarget)) clear(s); });
    document.addEventListener('keydown', e => {
        const svg = chartSvg(e);
        if (!svg || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        const fig = svg.closest('.ichart');
        const d = fig._d || (fig._d = JSON.parse(fig.dataset.chart));
        readout(svg, (fig._i == null ? d.labels.length - 1 : fig._i) + (e.key === 'ArrowRight' ? 1 : -1));
        e.preventDefault();
    });

    // ---- calibration: stated probability against how often it happened ----
    // A dot on the diagonal is a probability that meant what it said.
    function calibration(buckets) {
        const W = 300, H = 260, L = 44, R = 12, T = 12, B = 38, lo = 0.5, hi = 1;
        const x = v => L + (v - lo) / (hi - lo) * (W - L - R);
        const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
        const nmax = Math.max(...buckets.map(b => b.n));
        const axis = [0.5, 0.6, 0.7, 0.8, 0.9, 1].map(v =>
            `<line class="ich-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`
            + `<text class="ich-tick" x="${L - 6}" y="${y(v) + 3.5}" text-anchor="end">${v * 100}%</text>`
            + `<text class="ich-tick" x="${x(v)}" y="${H - B + 14}" text-anchor="middle">${v * 100}%</text>`).join('');
        const dots = buckets.map(b => `<g class="ich-pt" tabindex="0"><title>${esc(b.bucket)}: stated ${FMT.rate(b.stated)}, `
            + `won ${FMT.rate(b.won)} over ${b.n} picks</title><circle cx="${x(b.stated).toFixed(1)}" cy="${y(Math.max(lo, b.won)).toFixed(1)}" `
            + `r="12" fill="transparent"/><circle cx="${x(b.stated).toFixed(1)}" cy="${y(Math.max(lo, b.won)).toFixed(1)}" `
            + `r="${(4 + 5 * Math.sqrt(b.n / nmax)).toFixed(1)}" fill="${SERIES[0]}" stroke="var(--bg-card)" stroke-width="2"/></g>`).join('');
        return `<figure class="ichart ich-cal"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Calibration: `
            + `${buckets.map(b => `${b.bucket} stated ${FMT.rate(b.stated)} won ${FMT.rate(b.won)}`).join('; ')}">`
            + `${axis}<line class="ich-ref" x1="${x(lo)}" y1="${y(lo)}" x2="${x(hi)}" y2="${y(hi)}"/>${dots}`
            + `<text class="ich-tick" x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle">stated probability</text>`
            + `<text class="ich-tick" transform="rotate(-90 11 ${(T + H - B) / 2})" x="11" y="${(T + H - B) / 2}" text-anchor="middle">won</text>`
            + `</svg><figcaption class="chart-note">Each dot is a confidence bucket, sized by picks. On the dashed line the `
            + `stated probability was exactly right; below it the model was overconfident.</figcaption></figure>`;
    }

    // ---- slate chips: "a | b | c" fact lines become scannable chips ----
    const SIGNED = /(^|[\s(])([+−-])\$?\d/;
    // A per-trade mean or anything quoting a t-stat or interval is a statistic, and a sentence
    // holds several numbers: neither is toned by the sign of the first one.
    const STAT = /per trade|t = |95% CI|.{60}/;
    function chipify(root) {
        root.querySelectorAll('.prediction-slate:not(.chips)').forEach(el => {
            if (el.children.length) return;
            const parts = el.textContent.split(' | ').map(s => s.trim()).filter(Boolean);
            el.classList.add('chips');
            el.replaceChildren(...parts.map(t => {
                const s = document.createElement('span'), m = !STAT.test(t) && t.match(SIGNED);
                s.className = 'chip' + (m ? (m[2] === '+' ? ' pos' : ' neg') : '');
                s.textContent = t;
                return s;
            }));
        });
    }

    // ---- live board (home page hero): one tile per headline feed ----
    const curve = d => (d.equity_curve || []).map(p => p.equity);
    const book = (d, extra) => ({ value: FMT.pct(d.return_pct), tone: d.return_pct,
        sub: `$${(d.equity / 1000).toFixed(1)}K paper` + (extra || ''), series: curve(d) });
    const vsSpy = d => d.benchmark_return_pct == null ? '' : ` · SPY ${FMT.pct(d.benchmark_return_pct)}`;
    const record = (pr) => {
        if (!pr || !pr.n_games) return null;
        let c = 0, g = 0;
        const run = (pr.by_day || []).slice().reverse().map(d => (c += d.correct, g += d.games, c / g));
        return { value: `${(pr.accuracy * 100).toFixed(1)}%`, series: run.slice(5),
                 sub: `${pr.n_games} published picks · home team ${(pr.baseline_accuracy * 100).toFixed(0)}%` };
    };
    const TILES = [
        ['mf_book', 'Magic Formula book', d => book(d, vsSpy(d))],
        ['stock_levels', 'Five-strategy equity book', d => book(d, vsSpy(d))],
        ['swing_book', 'Swing book', d => book(d, vsSpy(d))],
        ['nba', 'NBA picks, straight up', d => record(d.published_record)],
        ['crypto_fund_carry', 'Funding carry fund', d => book(d, ` · ${d.closed_trades} trades`)],
        ['pm_btc_paper', 'Polymarket: best maker vs taker', d => {
            const control = (d.arms.find(a => a.role === 'control') || {}).name;
            const best = (d.comparisons || []).filter(c => c.control === control && c.diff != null)
                .reduce((a, c) => (!a || c.diff > a.diff ? c : a), null);
            if (!best) return null;
            let t = 0;
            return { value: `${best.diff >= 0 ? '+' : '−'}$${Math.abs(best.diff).toFixed(2)}`, tone: best.diff,
                     sub: `per ${d.unit}, ${best.treatment} · ${best.verdict} · ${(d.daily || []).length} days`,
                     series: (d.daily || []).map(x => (t += (x.pnl[best.treatment] || 0) - (x.pnl[best.control] || 0))) };
        }],
    ];
    async function liveBoard(el) {
        const now = Date.now();
        let freshest = 0, live = 0;
        const tiles = await Promise.all(TILES.map(async ([key, label, build]) => {
            const cfg = P.FEEDS[key];
            let d = null;
            try { d = await P.getJson(cfg.file); } catch (e) { d = null; }
            const t = d && d.generated_at ? new Date(d.generated_at).getTime() : NaN;
            const fresh = Number.isFinite(t) && now - t <= cfg.staleAfter;
            let m = null;
            if (fresh) { try { m = build(d); } catch (e) { m = null; } }
            if (fresh) { live += 1; freshest = Math.max(freshest, t); }
            const tone = m && m.tone != null ? (m.tone >= 0 ? ' pos' : ' neg') : '';
            return `<a class="tile" href="feed.html?feed=${esc(key)}">
                <span class="tile-label">${esc(label)}</span>
                <span class="tile-value${tone}">${esc(m ? m.value : '—')}</span>
                ${m && m.series && m.series.length > 1 ? spark(m.series) : '<span class="spark"></span>'}
                <span class="tile-sub">${esc(m ? m.sub : Number.isFinite(t)
                    ? `last published ${P.relativeAge(now - t)}` : 'not published yet')}</span>
            </a>`;
        }));
        el.innerHTML = `<div class="live-head"><span class="pulse${live ? '' : ' off'}"></span>`
            + `<span>${live} of ${TILES.length} headline feeds live`
            + (freshest ? ` · last publish ${esc(P.relativeAge(now - freshest))}` : '') + `</span></div>`
            + `<div class="tiles">${tiles.join('')}</div>`;
    }

    // ---- command palette: Cmd/Ctrl-K or "/" jumps to any feed or section ----
    function palette() {
        const items = Object.keys(P.FEEDS).map(k => ({ name: P.LABEL[k] || k, kind: 'Feed', href: `feed.html?feed=${k}` }))
            .concat([...document.querySelectorAll('main section[id] > .container > h2')].map(h => (
                { name: h.textContent.trim(), kind: 'Section', href: `#${h.closest('section').id}` })))
            .concat(document.getElementById('predictions') ? [] : [{ name: 'Home', kind: 'Page', href: 'index.html' }]);
        const box = document.createElement('div');
        box.className = 'palette';
        box.hidden = true;
        box.innerHTML = '<div class="palette-panel" role="dialog" aria-label="Jump to"><input type="text" '
            + 'placeholder="Jump to a feed or section…" aria-label="Search feeds and sections" autocomplete="off">'
            + '<ul role="listbox"></ul><p class="palette-hint">↑↓ to move · Enter to open · Esc to close</p></div>';
        document.body.appendChild(box);
        const input = box.querySelector('input'), list = box.querySelector('ul');
        let shown = [], at = 0;
        const draw = () => {
            const q = input.value.trim().toLowerCase();
            shown = items.filter(i => !q || i.name.toLowerCase().includes(q) || i.kind.toLowerCase().includes(q));
            at = Math.min(at, Math.max(0, shown.length - 1));
            list.replaceChildren(...shown.map((i, n) => {
                const li = document.createElement('li'), k = document.createElement('span');
                li.textContent = i.name; k.textContent = i.kind; li.appendChild(k);
                li.className = n === at ? 'on' : '';
                li.setAttribute('role', 'option');
                li.addEventListener('click', () => go(i));
                return li;
            }));
            const on = list.querySelector('.on');
            if (on) on.scrollIntoView({ block: 'nearest' });
        };
        const close = () => { box.hidden = true; };
        const open = () => { box.hidden = false; input.value = ''; at = 0; draw(); input.focus(); };
        const go = i => { close(); window.location.href = i.href; };
        input.addEventListener('input', () => { at = 0; draw(); });
        box.addEventListener('click', e => { if (e.target === box) close(); });
        document.addEventListener('keydown', e => {
            const typing = /INPUT|TEXTAREA/.test(document.activeElement.tagName);
            if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); open(); return; }
            if (box.hidden) return;
            if (e.key === 'Escape') close();
            if (e.key === 'ArrowDown') { at = Math.min(shown.length - 1, at + 1); draw(); e.preventDefault(); }
            if (e.key === 'ArrowUp') { at = Math.max(0, at - 1); draw(); e.preventDefault(); }
            if (e.key === 'Enter' && shown[at]) go(shown[at]);
        });
        document.querySelectorAll('[data-palette]').forEach(b => b.addEventListener('click', open));
    }

    window.UI = { chart, spark, calibration, FMT, SERIES };

    // Browser-only wiring. The render check loads this file without a real DOM.
    if (typeof MutationObserver === 'undefined' || !document.body) return;
    chipify(document);
    new MutationObserver(ms => ms.forEach(m => m.target.nodeType === 1 && chipify(m.target)))
        .observe(document.body, { childList: true, subtree: true });
    palette();
    const board = document.getElementById('live-board');
    if (board) liveBoard(board);
    // Sections ease in as they arrive. Skipped entirely for readers who ask for less motion.
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
        const io = new IntersectionObserver(es => es.forEach(e => {
            if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
        }), { rootMargin: '0px 0px -8% 0px' });
        document.querySelectorAll('main section:not(#hero), .prediction-block').forEach(s => { s.classList.add('reveal'); io.observe(s); });
    }
})();
