import { getContext } from '../../../extensions.js';
import { eventSource, event_types } from '../../../../script.js';
import './suite-core.js';   // the suite's shared core: one seal for the floating buttons, the request queue, one "when and where"
import { rt, loadSettings, pruneOldStates, freshState, loadState, saveState, byId } from './state.js';
import { arcIndexes, applyArcVisibility, updateInjections, interceptPromptChat } from './arcs.js';
import { makeArc, buildAndClose, setClosed, deleteArc, toggleMark, renderAll, setupUI, observeChat } from './ui.js';

/* ============================================================
   TAVERN DOORS
   Old stretches of a story do not need to be forgotten — they need to be
   seen at a lower resolution. An arc is a set of messages you pick by hand:
   they stay in the chat file and on your screen, they stop going to the
   model, and a dense factual summary takes their place at the position in
   the conversation where they used to be.
   ============================================================ */

globalThis.TavernDoors_intercept = interceptPromptChat;

/* ============================================================
   BRIDGE — the same CRUD the panel uses, reachable from other modules
   and from the console. Every call saves, re-hides and re-aims the
   injections, so nothing can be left half-applied.
   ============================================================ */
window.DOORS = {
    available: true,
    marks: () => (rt.state ? rt.state.marks.slice() : []),
    mark: (i) => { if (!rt.stateReady) return false; toggleMark(Number(i)); return true; },
    clearMarks: () => { if (!rt.stateReady) return false; rt.state.marks = []; saveState(); renderAll(); return true; },
    arcs: () => (rt.state ? rt.state.arcs.map(a => ({
        id: a.id, title: a.title, summary: a.summary, closed: a.closed,
        collapsed: a.collapsed, size: arcIndexes(a, getContext().chat || []).length
    })) : []),
    create: () => { const a = makeArc(); renderAll(); return a ? a.id : null; },
    summarize: async (id) => { const a = byId(id); if (!a) return false; await buildAndClose(a); return true; },
    setSummary: (id, text) => {
        const a = byId(id); if (!a) return false;
        a.summary = String(text || ''); saveState(); updateInjections(); renderAll(); return true;
    },
    rename: (id, title) => { const a = byId(id); if (!a) return false; a.title = String(title || a.title); saveState(); updateInjections(); renderAll(); return true; },
    close: (id) => { const a = byId(id); if (!a) return false; setClosed(a, true); return true; },
    open: (id) => { const a = byId(id); if (!a) return false; setClosed(a, false); return true; },
    remove: (id) => { const a = byId(id); if (!a) return false; deleteArc(a); return true; },
    refresh: () => { applyArcVisibility(); updateInjections(); renderAll(); }
};

/* ============================================================
   WIRING
   ============================================================ */
jQuery(() => {
    console.log('[Doors] loaded');
    try { loadSettings(); pruneOldStates(); } catch (e) { console.error('[Doors] settings failed:', e); }
    try { setupUI(); } catch (e) { console.error('[Doors] panel failed:', e); }

    if (getContext().chatId) { loadState(); applyArcVisibility(); }
    updateInjections();
    observeChat();
    renderAll();

    eventSource.on(event_types.CHAT_CHANGED, (chatIdArg) => {
        rt.stateReady = false; rt.currentChatId = null; rt.pendingChatId = chatIdArg || null;
        rt.state = freshState();
        setTimeout(() => {
            try {
                loadState(rt.pendingChatId || getContext().chatId);
                applyArcVisibility();
                updateInjections();
                observeChat();
                renderAll();
            } catch (e) { console.error('[Doors] chat switch failed:', e); }
        }, 120);
    });

    ['MORE_MESSAGES_LOADED', 'CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'MESSAGE_DELETED',
        'MESSAGE_UPDATED', 'MESSAGE_EDITED', 'MESSAGE_SWIPED', 'GENERATION_ENDED', 'CHAT_LOADED']
        .forEach(k => {
            if (!event_types[k]) return;
            eventSource.on(event_types[k], () => {
                // Edits and deletions move indexes; re-anchor, re-hide and re-aim the
                // injection depths before anything else touches the prompt.
                try { applyArcVisibility(); updateInjections(); renderAll(); }
                catch (e) { console.error('[Doors] refresh failed:', e); }
            });
        });

    eventSource.on(event_types.MESSAGE_SENT, () => { try { updateInjections(); } catch (e) { } });
});
