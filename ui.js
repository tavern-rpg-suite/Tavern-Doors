import { getContext } from '../../../extensions.js';
import { defaultSettings } from './constants.js';
import { rt, t, esc, saveSettings, sanitizeArc, saveState } from './state.js';
import { hasKey, borrowedFrom } from './api.js';
import { anchorFor, arcIndexes, arcOf, applyArcVisibility, updateInjections, summarizeArc } from './arcs.js';

function findDivider(arcId) {
    return [...document.querySelectorAll('.doors-divider')].find(el => el.getAttribute('data-arc') === arcId) || null;
}

/* ============================================================
   ARC OPERATIONS
   ============================================================ */
export function makeArc() {
    const chat = getContext().chat || [];
    const marks = (rt.state.marks || []).filter(i => chat[i]).sort((a, b) => a - b);
    if (!marks.length) return null;
    if (marks.some(i => arcOf(i, chat))) { toastr.warning(t('overlap')); return null; }

    const arc = sanitizeArc({
        id: 'arc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        title: t('arc_untitled', { n: rt.state.arcs.length + 1 }),
        anchors: marks.map(i => anchorFor(chat, i)),
        summary: '', closed: false, collapsed: true
    });
    rt.state.arcs.push(arc);
    rt.state.marks = [];
    saveState();
    return arc;
}

export async function buildAndClose(arc) {
    if (rt.busy) { toastr.info(t('toast_busy')); return; }
    if (!hasKey()) {
        toastr.warning(t('toast_nokey'));
        arc.closed = true; applyArcVisibility(); saveState(); updateInjections(); renderAll();
        return;
    }
    rt.busy = true;
    renderAll();
    try {
        arc.summary = await summarizeArc(arc, (i, n) => {
            const d = findDivider(arc.id);
            const el = d ? d.querySelector('.doors-progress') : null;
            if (el) el.textContent = t('chunk_of', { i, n });
            const p = document.querySelector('#doors-panel .doors-progress');
            if (p) p.textContent = t('chunk_of', { i, n });
        });
        arc.closed = true;
        toastr.success(t('toast_made'));
    } catch (e) {
        console.error('[Doors] summarisation failed:', e);
        toastr.error(t('toast_err'));
    } finally {
        rt.busy = false;
        applyArcVisibility();
        saveState();
        updateInjections();
        renderAll();
    }
}

export function setClosed(arc, closed) {
    arc.closed = !!closed;
    applyArcVisibility();
    saveState();
    updateInjections();
    renderAll();
}

export function deleteArc(arc) {
    const i = rt.state.arcs.indexOf(arc);
    if (i >= 0) rt.state.arcs.splice(i, 1);
    applyArcVisibility();
    saveState();
    updateInjections();
    renderAll();
    toastr.info(t('toast_del'));
}

// Shift-click fills everything between the nearest existing mark and this one.
// Marking forty messages one at a time is the single most tiring part of building
// an arc, and an arc is almost always a contiguous stretch anyway.
export function markRange(i) {
    const chat = getContext().chat || [];
    if (!rt.state.marks.length) { toggleMark(i); return; }
    let anchor = rt.state.marks[0];
    rt.state.marks.forEach(m => { if (Math.abs(m - i) < Math.abs(anchor - i)) anchor = m; });
    const lo = Math.min(anchor, i), hi = Math.max(anchor, i);
    let added = 0;
    for (let k = lo; k <= hi; k++) {
        const m = chat[k];
        if (!m || m.is_user && false) continue;      // user lines belong in the arc too
        if (!m || arcOf(k, chat)) continue;          // already inside another arc
        if (!rt.state.marks.includes(k)) { rt.state.marks.push(k); added++; }
    }
    saveState(); renderAll();
    // Report BOTH numbers. Saying only how many were added reads as a miscount when
    // something was already marked: "42" against an arc of 43 looks like a lost message.
    if (added) toastr.info(t('toast_range', { n: added, tot: rt.state.marks.length }));
}

// "Everything from here to the end" — the usual shape of a fresh arc.
export function markTail(n) {
    const chat = getContext().chat || [];
    const from = Math.max(0, chat.length - Math.max(1, n));
    let added = 0;
    for (let k = from; k < chat.length; k++) {
        const m = chat[k];
        if (!m || arcOf(k, chat)) continue;
        if (!rt.state.marks.includes(k)) { rt.state.marks.push(k); added++; }
    }
    saveState(); renderAll();
    toastr.info(t('toast_range', { n: added, tot: rt.state.marks.length }));
}

export function toggleMark(i) {
    const chat = getContext().chat || [];
    if (arcOf(i, chat)) return;
    const at = rt.state.marks.indexOf(i);
    if (at >= 0) rt.state.marks.splice(at, 1); else rt.state.marks.push(i);
    saveState();
    renderAll();
}

/* ============================================================
   RENDERING
   ============================================================ */
export function messageEl(i) { return document.querySelector(`#chat .mes[mesid="${i}"]`); }

export function renderMarks() {
    const chat = getContext().chat || [];
    document.querySelectorAll('#chat .mes[mesid]').forEach(el => {
        const i = parseInt(el.getAttribute('mesid'), 10);
        if (isNaN(i)) return;
        const arc = arcOf(i, chat);
        const marked = rt.state.marks.includes(i);

        el.classList.toggle('doors-marked', marked && !arc);
        el.classList.toggle('doors-in-arc', !!arc);
        el.classList.toggle('doors-closed', !!(arc && arc.closed));
        el.classList.toggle('doors-folded', !!(arc && arc.closed && arc.collapsed && rt.settings.collapse));
        el.classList.toggle('doors-faded', !!(arc && arc.closed && rt.settings.fade && !(arc.collapsed && rt.settings.collapse)));

        // the door button lives with the other message buttons
        const bar = el.querySelector('.mes_buttons');
        if (bar && !bar.querySelector('.doors-mark-btn')) {
            const b = document.createElement('div');
            b.className = 'mes_button doors-mark-btn fa-solid fa-door-closed';
            b.title = t('mark') + ' — ' + t('mark_shift');
            b.addEventListener('click', (e) => {
                e.stopPropagation();
                const cur = parseInt(el.getAttribute('mesid'), 10);
                if (isNaN(cur)) return;
                if (e.shiftKey) markRange(cur); else toggleMark(cur);
            });
            bar.prepend(b);
        }
        const btn = bar && bar.querySelector('.doors-mark-btn');
        if (btn) {
            btn.classList.toggle('doors-on', marked);
            btn.style.display = arc ? 'none' : '';
            btn.title = (marked ? t('unmark') : t('mark')) + ' — ' + t('mark_shift');
        }
    });
}

export function dividerHtml(arc, count) {
    const st = arc.closed ? t('closed_note') : t('open_note');
    const body = arc.summary
        ? `<div class="doors-sum">${esc(arc.summary)}</div>`
        : `<div class="doors-sum doors-empty">${esc(t('no_summary'))}</div>`;
    return `
        <div class="doors-div-head">
            <div class="doors-div-title">
                <i class="fa-solid ${arc.closed ? 'fa-door-closed' : 'fa-door-open'}"></i>
                <span class="doors-title-text">${esc(arc.title)}</span>
                <span class="doors-div-meta">${esc(t('arc_of', { n: count }))} · ${esc(st)}</span>
            </div>
            <div class="doors-div-actions">
                <span class="doors-progress"></span>
                <button class="doors-btn doors-act-fold" title="${esc(arc.collapsed ? t('expand') : t('collapse'))}"><i class="fa-solid ${arc.collapsed ? 'fa-chevron-down' : 'fa-chevron-up'}"></i></button>
                <button class="doors-btn doors-act-toggle">${esc(arc.closed ? t('open') : t('close'))}</button>
                <button class="doors-btn doors-act-edit" title="${esc(t('edit'))}"><i class="fa-solid fa-pen"></i></button>
                <button class="doors-btn doors-act-re" title="${esc(t('resummarize'))}"><i class="fa-solid fa-rotate-right"></i></button>
                <button class="doors-btn doors-danger doors-act-del" title="${esc(t('del'))}"><i class="fa-solid fa-trash"></i></button>
            </div>
        </div>
        ${body}
        <div class="doors-edit" style="display:none;">
            <textarea class="doors-edit-title" rows="1" placeholder="…">${esc(arc.title)}</textarea>
            <textarea class="doors-edit-sum" rows="8" placeholder="${esc(t('empty_ph'))}">${esc(arc.summary)}</textarea>
            <div class="doors-edit-actions">
                <button class="doors-btn doors-act-save">${esc(t('save'))}</button>
                <button class="doors-btn doors-act-cancel">${esc(t('cancel'))}</button>
            </div>
        </div>`;
}

export function renderDividers() {
    const chat = getContext().chat || [];
    const live = new Set();

    rt.state.arcs.forEach(arc => {
        const idx = arcIndexes(arc, chat);
        if (!idx.length) return;
        const host = messageEl(idx[0]);
        if (!host) return;                       // that stretch is not on screen right now
        live.add(arc.id);

        let div = findDivider(arc.id);
        if (!div) {
            div = document.createElement('div');
            div.className = 'doors-divider';
            div.setAttribute('data-arc', arc.id);
            host.insertAdjacentElement('beforebegin', div);
        } else if (div.nextElementSibling !== host) {
            host.insertAdjacentElement('beforebegin', div);   // messages moved; follow them
        }
        div.classList.toggle('doors-div-closed', arc.closed);
        div.classList.toggle('doors-div-busy', rt.busy);
        div.innerHTML = dividerHtml(arc, idx.length);
        bindDivider(div, arc);
    });

    document.querySelectorAll('.doors-divider').forEach(d => {
        if (!live.has(d.getAttribute('data-arc'))) d.remove();
    });
}

export function bindDivider(div, arc) {
    const q = (s) => div.querySelector(s);
    q('.doors-act-fold')?.addEventListener('click', () => { arc.collapsed = !arc.collapsed; saveState(); renderAll(); });
    q('.doors-act-toggle')?.addEventListener('click', () => setClosed(arc, !arc.closed));
    q('.doors-act-re')?.addEventListener('click', () => buildAndClose(arc));
    q('.doors-act-del')?.addEventListener('click', () => { if (confirm(t('confirm_del'))) deleteArc(arc); });
    q('.doors-act-edit')?.addEventListener('click', () => {
        const box = q('.doors-edit');
        const sum = q('.doors-sum');
        const on = box.style.display === 'none';
        box.style.display = on ? '' : 'none';
        if (sum) sum.style.display = on ? 'none' : '';
    });
    q('.doors-act-cancel')?.addEventListener('click', () => renderAll());
    q('.doors-act-save')?.addEventListener('click', () => {
        arc.title = q('.doors-edit-title').value.trim() || arc.title;
        arc.summary = q('.doors-edit-sum').value.trim();
        saveState(); updateInjections(); renderAll();
    });
}

export function panelHtml() {
    const marks = rt.state.marks.length;
    const arcs = rt.state.arcs;
    return `
        <div class="doors-body">
            <div class="doors-marks">
                <label class="doors-tail">${esc(t('mark_tail'))}
                    <input type="number" id="doors-tailn" class="text_pole" min="1" max="500" value="30" style="width:64px;">
                    <button class="doors-btn doors-tail-go">${esc(t('mark_go'))}</button>
                </label>
            </div>
            <div class="doors-marks">
                ${marks
            ? `<button class="doors-btn doors-primary doors-make">${esc(t('make', { n: marks }))}</button>
                       <button class="doors-btn doors-clear">${esc(t('clear_marks'))}</button>`
            : `<div class="doors-hint">${esc(t('marked_none'))}</div>`}
                <span class="doors-progress"></span>
            </div>
            <div class="doors-list">
                ${arcs.length ? arcs.map((a, n) => {
                const idx = arcIndexes(a, getContext().chat || []);
                return `<div class="doors-item${a.closed ? ' closed' : ''}" data-arc="${esc(a.id)}">
                        <i class="fa-solid ${a.closed ? 'fa-door-closed' : 'fa-door-open'}"></i>
                        <span class="doors-item-title">${esc(a.title)}</span>
                        <span class="doors-item-meta">${esc(t('arc_of', { n: idx.length }))}</span>
                        <button class="doors-btn doors-rename" title="${esc(t('rename'))}"><i class="fa-solid fa-pen"></i></button>
                        <button class="doors-btn doors-jump" title="${esc(t('jump'))}">↧</button>
                    </div>`;
            }).join('') : `<div class="doors-hint">${esc(t('no_arcs'))}</div>`}
            </div>
        </div>`;
}

export function renderPanel() {
    const p = document.getElementById('doors-panel');
    if (!p) return;
    p.innerHTML = panelHtml();
    p.querySelector('.doors-make')?.addEventListener('click', async () => {
        const arc = makeArc();
        if (arc) { renderAll(); await buildAndClose(arc); }
    });
    p.querySelector('.doors-tail-go')?.addEventListener('click', () => {
        const n = parseInt(p.querySelector('#doors-tailn').value, 10);
        markTail(isNaN(n) ? 30 : n);
    });
    p.querySelector('.doors-clear')?.addEventListener('click', () => { rt.state.marks = []; saveState(); renderAll(); });
    p.querySelectorAll('.doors-item').forEach(it => {
        it.querySelector('.doors-rename')?.addEventListener('click', () => {
            const arc = rt.state.arcs.find(a => a.id === it.getAttribute('data-arc'));
            if (!arc) return;
            const name = prompt(t('rename_ask'), arc.title);
            if (name === null) return;
            arc.title = String(name).trim() || arc.title;
            saveState(); updateInjections(); renderAll();
        });
        it.querySelector('.doors-jump')?.addEventListener('click', () => {
            const d = findDivider(it.getAttribute('data-arc'));
            if (d) d.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    });
}

let renderTimer = null;
export function renderAll() { clearTimeout(renderTimer); renderTimer = setTimeout(doRender, 60); }
export function doRender() {
    if (!rt.settings.enabled || !rt.stateReady) {
        document.querySelectorAll('.doors-divider').forEach(d => d.remove());
        return;
    }
    try { renderMarks(); renderDividers(); renderPanel(); }
    catch (e) { console.error('[Doors] render failed:', e); }
}

/* ---------- settings drawer ---------- */
export function settingsHtml() {
    return `
<div class="extension_settings doors-settings">
    <div class="inline-drawer">
        <div class="doors-drawer-toggle inline-drawer-header" style="cursor:pointer;">
            <b><i class="fa-solid fa-door-open"></i> ${esc(t('set_title'))}</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content" style="display:none; padding-top:6px;">
            <div class="doors-top">
                <label class="checkbox_label"><input type="checkbox" id="doors-enabled"> <span>${esc(t('set_enable'))}</span></label>
                <select id="doors-lang" class="text_pole" title="${esc(t('set_lang'))}" aria-label="${esc(t('set_lang'))}">
                    <option value="en">English</option><option value="ru">Русский</option>
                </select>
            </div>
            <div class="doors-sub">
                <div class="doors-subhead">🔌 ${esc(t('sec_api'))}</div>
                <div id="doors-nokey-warn" class="doors-warn">${esc(t('warn_nokey'))}</div>
                <div id="doors-borrow" class="doors-hint"><span></span></div>
                <input type="text" id="doors-base" class="text_pole" placeholder="${esc(t('set_url'))}" aria-label="${esc(t('set_url'))}">
                <input type="password" id="doors-key" class="text_pole" placeholder="${esc(t('set_key'))}" aria-label="${esc(t('set_key'))}">
                <input type="text" id="doors-model" class="text_pole" placeholder="${esc(t('set_model'))}" aria-label="${esc(t('set_model'))}">
                <div class="doors-hint">${esc(t('hint_keys'))}</div>
            </div>
            <div class="doors-sub">
                <div class="doors-subhead">📜 ${esc(t('sec_sum'))}</div>
                <div class="doors-srow"><label for="doors-chunk">${esc(t('set_chunk').replace(/[:：]\s*$/, ''))}</label><input type="number" id="doors-chunk" class="text_pole" min="4" max="40"></div>
                <div class="doors-hint">${esc(t('hint_chunk'))}</div>
                <div class="doors-srow"><label for="doors-tokens">${esc(t('set_tokens').replace(/[:：]\s*$/, ''))}</label><input type="number" id="doors-tokens" class="text_pole" min="300" max="8000" step="100"></div>
                <div class="doors-srow"><label for="doors-words">${esc(t('set_words').replace(/[:：]\s*$/, ''))}</label><input type="number" id="doors-words" class="text_pole" min="60" max="1200" step="20"></div>
                <div class="doors-srow"><label for="doors-outlang">${esc(t('set_outlang').replace(/[:：]\s*$/, ''))}</label>
                    <select id="doors-outlang" class="text_pole">
                        <option value="auto">${esc(t('lang_auto'))}</option>
                        <option value="ru">Русский</option><option value="en">English</option>
                    </select></div>
            </div>
            <div class="doors-sub">
                <div class="doors-subhead">🧱 ${esc(t('sec_place'))}</div>
                <label class="checkbox_label"><input type="checkbox" id="doors-interceptor"> <span>${esc(t('set_interceptor'))}</span></label>
                <div class="doors-hint">${esc(t('hint_interceptor'))}</div>
                <div class="doors-srow"><label for="doors-maxdepth">${esc(t('set_depth_cap').replace(/[:：]\s*$/, ''))}</label><input type="number" id="doors-maxdepth" class="text_pole" min="0" max="200"></div>
                <div class="doors-hint">${esc(t('hint_depth_cap'))}</div>
            </div>
            <div class="doors-sub">
                <div class="doors-subhead">👁️ ${esc(t('sec_view'))}</div>
                <label class="checkbox_label"><input type="checkbox" id="doors-collapse"> <span>${esc(t('set_collapse'))}</span></label>
                <label class="checkbox_label"><input type="checkbox" id="doors-fade"> <span>${esc(t('set_fade'))}</span></label>
                <label class="checkbox_label"><input type="checkbox" id="doors-debug"> <span>${esc(t('set_debug'))}</span></label>
            </div>
            <div class="doors-sub doors-sub-panel">
                <div class="doors-panel-title"><i class="fa-solid fa-door-open"></i> ${esc(t('title'))}</div>
                <div id="doors-panel"></div>
            </div>
        </div>
    </div>
</div>`;
}

export function setupUI() {
    $('.doors-settings').remove();
    $('#extensions_settings').append(settingsHtml());
    $('.doors-drawer-toggle').on('click', function () {
        $(this).next().slideToggle();
        $(this).find('.inline-drawer-icon').toggleClass('down up');
    });

    const chk = (sel, key, after) => $(sel).prop('checked', !!rt.settings[key]).on('change', function () {
        rt.settings[key] = this.checked; saveSettings(); if (after) after();
    });
    const txt = (sel, key, after) => $(sel).val(rt.settings[key]).on('change', function () {
        rt.settings[key] = $(this).val(); saveSettings(); if (after) after();
    });
    const num = (sel, key, lo, hi) => $(sel).val(rt.settings[key]).on('change', function () {
        const v = parseInt($(this).val(), 10);
        rt.settings[key] = Math.max(lo, Math.min(hi, isNaN(v) ? defaultSettings[key] : v));
        $(this).val(rt.settings[key]); saveSettings();
    });

    // the source's name in the screen's own language (it was always Russian, on the English screen too)
    const SRC = { tavern_rpg_engine: 'Tavern RPG Engine', rpg_phone: t('src_phone'), rpg_diary: t('src_diary'), rpg_map: t('src_map'), rpg_map_engine: t('src_map'), rpg_dungeons: t('src_dungeons') };
    const refreshKey = () => {
        const from = borrowedFrom();
        $('#doors-nokey-warn').toggle(!hasKey());
        $('#doors-borrow').toggle(!!from).find('span').text(from ? t('note_borrow', { src: SRC[from] || from }) : '');
    };

    chk('#doors-enabled', 'enabled', () => { applyArcVisibility(); updateInjections(); renderAll(); });
    chk('#doors-interceptor', 'useInterceptor', () => { applyArcVisibility(); updateInjections(); renderAll(); });
    chk('#doors-collapse', 'collapse', renderAll);
    chk('#doors-fade', 'fade', renderAll);
    chk('#doors-debug', 'debug');
    txt('#doors-base', 'baseUrl');
    txt('#doors-key', 'apiKey', refreshKey);
    txt('#doors-model', 'model', refreshKey);
    num('#doors-chunk', 'chunkSize', 4, 40);
    num('#doors-tokens', 'maxTokens', 300, 8000);
    num('#doors-words', 'summaryWords', 60, 1200);
    num('#doors-maxdepth', 'maxDepth', 0, 200);
    $('#doors-outlang').val(rt.settings.outputLang || 'auto').on('change', function () {
        rt.settings.outputLang = $(this).val(); saveSettings();
    });
    $('#doors-lang').val(rt.settings.language || 'ru').on('change', function () {
        rt.settings.language = $(this).val(); saveSettings(); setupUI(); renderAll();
    });
    refreshKey();
}

/* ---------- chat observer: SillyTavern rebuilds message bodies constantly ---------- */
let observer = null;
export function observeChat() {
    const chatEl = document.getElementById('chat');
    if (!chatEl) return;
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => renderAll());
    observer.observe(chatEl, { childList: true, subtree: false });
}
