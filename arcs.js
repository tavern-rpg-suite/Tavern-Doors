import { getContext } from '../../../extensions.js';
import { saveChatDebounced, setExtensionPrompt, extension_prompt_roles } from '../../../../script.js';
import { PROMPT_PREFIX } from './constants.js';
import { rt, dbg } from './state.js';
import { callAI } from './api.js';
import { extractSys, reduceSys, stripMarkdown } from './prompts.js';

/* ============================================================
   ANCHORS
   Message ids are array indexes and they shift when something above is
   deleted. Each anchor therefore carries a fingerprint, and a shifted arc
   re-finds itself instead of silently pointing at the wrong scene.
   ============================================================ */
export function sigOf(msg) {
    const s = (msg?.name || '') + '|' + String(msg?.mes || '').slice(0, 60);
    let h = 0;
    for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    return String(h);
}

export function anchorFor(chat, i) { return { i, sig: sigOf(chat[i]) }; }

export function resolveAnchor(chat, a) {
    if (!a) return -1;
    if (chat[a.i] && sigOf(chat[a.i]) === a.sig) return a.i;
    for (let d = 1; d <= 40; d++) {                       // it moved; look outward
        const lo = a.i - d, hi = a.i + d;
        if (lo >= 0 && chat[lo] && sigOf(chat[lo]) === a.sig) return lo;
        if (hi < chat.length && chat[hi] && sigOf(chat[hi]) === a.sig) return hi;
    }
    return -1;
}

export function arcIndexes(arc, chat) {
    const out = [];
    let moved = false;
    arc.anchors.forEach(a => {
        const i = resolveAnchor(chat, a);
        if (i < 0) return;
        if (i !== a.i) { a.i = i; moved = true; }
        out.push(i);
    });
    if (moved) dbg('arc re-anchored', arc.id);
    return out.sort((x, y) => x - y);
}

export function arcOf(i, chat) {
    return rt.state.arcs.find(a => arcIndexes(a, chat).includes(i)) || null;
}

/* ============================================================
   HIDING
   The same flag SillyTavern's own /hide uses. The previous value is recorded
   so that reopening an arc restores exactly what was there before, including
   messages that were already hidden for other reasons.
   ============================================================ */
export function hideMessage(msg) {
    if (!msg) return;
    if (!msg.extra) msg.extra = {};
    if (msg.extra.doorsHidden) return;
    msg.extra.doorsHidden = true;
    msg.extra.doorsPrev = !!msg.is_system;
    msg.is_system = true;
}

export function showMessage(msg) {
    if (!msg || !msg.extra || !msg.extra.doorsHidden) return;
    msg.is_system = !!msg.extra.doorsPrev;
    delete msg.extra.doorsHidden;
    delete msg.extra.doorsPrev;
}

export function applyArcVisibility() {
    const chat = getContext().chat || [];
    // First reopen everything we ever closed, then close what is currently closed.
    // Cheaper to reason about than tracking deltas, and self-healing after edits.
    chat.forEach(showMessage);
    // With the interceptor doing the work, the messages must stay UNhidden: it needs
    // to find them in the prompt array to take them out and put the summary in their
    // place. They are still folded away on screen — that is CSS, not this flag.
    if (!rt.settings.useInterceptor) {
        rt.state.arcs.forEach(arc => {
            if (!arc.closed) return;
            arcIndexes(arc, chat).forEach(i => hideMessage(chat[i]));
        });
    }
    saveChatDebounced();
}

/* ============================================================
   INJECTION
   The summary goes in at the depth where its messages used to be, counted in
   messages the model will actually see. Hidden ones are not in the prompt, so
   they are not counted — which is what puts the summary back in its own place
   in the chronology instead of at the end.
   ============================================================ */
export function visibleAfter(chat, lastIdx) {
    let n = 0;
    for (let i = lastIdx + 1; i < chat.length; i++) {
        const m = chat[i];
        if (!m || m.is_system) continue;
        n++;
    }
    return n;
}

export function updateInjections() {
    rt.injectedKeys.forEach(k => setExtensionPrompt(k, '', 0, 0, false));
    rt.injectedKeys = [];
    if (!rt.settings.enabled || !rt.stateReady) return;
    // The interceptor puts the summary into the prompt itself; injecting it as well
    // would send every summary twice.
    if (rt.settings.useInterceptor) return;
    const chat = getContext().chat || [];

    // Arcs are placed oldest first, so that clamping below can keep them in order.
    const live = rt.state.arcs
        .filter(a => a.closed && a.summary)
        .map(a => ({ arc: a, idx: arcIndexes(a, chat) }))
        .filter(x => x.idx.length)
        .map(x => ({ arc: x.arc, raw: visibleAfter(chat, x.idx[x.idx.length - 1]) }))
        .sort((a, b) => b.raw - a.raw);          // deepest (oldest) first

    // The ceiling matters more than it looks. Ask SillyTavern for a depth greater
    // than the number of messages it actually put in the prompt and it does not
    // pin the text to the start of the chat history — it lifts it out above the
    // whole preamble, ahead of the system instructions and the character card.
    // The model then reads what happened before it knows who anyone is. So a depth
    // past the window is capped, and each older arc is placed one step deeper than
    // the next, which keeps their order even once they are all pressed against the
    // ceiling together.
    const cap = Math.max(0, Math.min(200, parseInt(rt.settings.maxDepth, 10) || 0));
    let ceiling = cap;

    live.forEach(({ arc, raw }) => {
        let depth = raw;
        if (cap > 0 && depth > ceiling) depth = ceiling;
        ceiling = Math.max(0, depth - 1);

        const key = PROMPT_PREFIX + arc.id;
        const head = arc.title ? `[${arc.title}]` : '[Earlier in this story]';
        const text = `\n${head}\n${arc.summary}\n`;
        setExtensionPrompt(key, text, 2, depth, false, extension_prompt_roles.SYSTEM);
        rt.injectedKeys.push(key);
        dbg('inject', arc.title, 'depth', depth, raw !== depth ? '(capped from ' + raw + ')' : '');
    });
}

/* ============================================================
   SUMMARISING
   ============================================================ */
export function transcriptOf(chat, idx) {
    return idx.map(i => {
        const m = chat[i];
        if (!m) return '';
        return `${m.name || (m.is_user ? 'User' : 'Character')}: ${String(m.mes || '').trim()}`;
    }).filter(Boolean).join('\n\n');
}

export async function summarizeArc(arc, onProgress) {
    const ctx = getContext();
    const chat = ctx.chat || [];
    const idx = arcIndexes(arc, chat);
    if (!idx.length) return '';

    const user = ctx.name1 || 'User';
    // Whoever speaks most in the arc is the one the extractor should focus on.
    const counts = {};
    idx.forEach(i => { const m = chat[i]; if (m && !m.is_user && m.name) counts[m.name] = (counts[m.name] || 0) + 1; });
    const char = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || ctx.name2 || 'Character';

    const size = Math.max(4, Math.min(40, parseInt(rt.settings.chunkSize, 10) || 14));
    const chunks = [];
    for (let i = 0; i < idx.length; i += size) chunks.push(idx.slice(i, i + size));

    const parts = [];
    for (let c = 0; c < chunks.length; c++) {
        if (onProgress) onProgress(c + 1, chunks.length);
        const body = transcriptOf(chat, chunks[c]);
        const out = await callAI(extractSys(char, user), body, rt.settings.maxTokens);
        parts.push(out);
    }
    // The reduce pass runs even for a single chunk: raw extracted facts are not a
    // summary, and it is the second pass that turns them into one.
    if (onProgress) onProgress(chunks.length, chunks.length, true);
    const joined = parts.length === 1
        ? parts[0]
        : parts.map((p, i) => `--- EXTRACT ${i + 1} of ${parts.length} ---\n${p}`).join('\n\n');
    const words = Math.max(60, Math.min(1200, parseInt(rt.settings.summaryWords, 10) || 300));
    const out = await callAI(reduceSys(char, user), joined, Math.round(words * 2.2) + 200);
    return stripMarkdown(out);
}

/* ============================================================
   THE INTERCEPTOR
   Depth injection could never do what this module is for. It says "put this text
   N messages from the end", and N is counted over the history SillyTavern actually
   sent — so an arc further back than the window has no position to point at and
   the text lands above everything, all arcs piled together at the top.

   SillyTavern hands an extension the prompt's message array before generation and
   lets it edit that array directly. So the arc's messages are simply REMOVED and
   the summary is put in their place, as an ordinary message. No arithmetic, no
   clamping, no dependence on how injections are ordered: live messages, summary,
   live messages, summary — in the order they happened.
   ============================================================ */
export async function interceptPromptChat(chat) {
    try {
        if (!rt.settings.enabled || !rt.settings.useInterceptor || !rt.stateReady) return;
        if (!Array.isArray(chat) || !chat.length) return;
        const arcs = (rt.state.arcs || []).filter(a => a.closed && a.summary);
        if (!arcs.length) return;

        for (const arc of arcs) {
            const sigs = new Set((arc.anchors || []).map(a => a.sig));
            if (!sigs.size) continue;

            // Lowest index wins: that is where the arc began, and where its summary goes.
            let at = -1, found = 0;
            for (let i = chat.length - 1; i >= 0; i--) {
                if (sigs.has(sigOf(chat[i]))) { at = i; found++; }
            }
            if (!found) continue;               // this arc is outside the window entirely

            for (let i = chat.length - 1; i >= 0; i--) {
                if (sigs.has(sigOf(chat[i]))) chat.splice(i, 1);
            }
            const head = arc.title ? `[${arc.title}]` : '[Earlier in this story]';
            chat.splice(Math.max(0, Math.min(at, chat.length)), 0, {
                name: 'System',
                is_user: false,
                is_system: false,          // a system-flagged entry would be dropped again
                is_name: false,
                send_date: 0,
                mes: `${head}\n${arc.summary}`,
                extra: { doors_summary: true, doors_arc: arc.id }
            });
            dbg('interceptor: replaced', found, 'messages with', arc.title);
        }
        rt.interceptorRan = Date.now();
    } catch (e) {
        console.error('[Doors] interceptor failed:', e);
    }
}
