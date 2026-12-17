import { getContext, extension_settings } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';
import { MODULE_NAME, STATE_TTL_MS, defaultSettings } from './constants.js';
import { translate } from './locales/i18n.js';

export const rt = {
    settings: {},
    state: null,
    currentChatId: null,
    pendingChatId: null,
    stateReady: false,
    busy: false,
    injectedKeys: [],
    interceptorRan: 0,
};

export function t(key, vars) {
    return translate(rt.settings.language, key, vars);
}

export function esc(x) {
    return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function outLang() {
    if (rt.settings.outputLang === 'en') return 'English';
    if (rt.settings.outputLang === 'ru') return 'Russian';
    return rt.settings.language === 'ru' ? 'Russian' : 'English';
}

export function dbg(...a) {
    if (rt.settings.debug) console.log('[Doors]', ...a);
}

/* ---------- settings plumbing ---------- */
export function loadSettings() {
    if (!extension_settings[MODULE_NAME]) extension_settings[MODULE_NAME] = {};
    rt.settings = Object.assign({}, defaultSettings, extension_settings[MODULE_NAME]);
    if (!rt.settings.chatStates || typeof rt.settings.chatStates !== 'object') rt.settings.chatStates = {};
}

export function saveSettings() {
    extension_settings[MODULE_NAME] = rt.settings;
    saveSettingsDebounced();
}

export function pruneOldStates() {
    // Chat states outlive the chats themselves; without this the settings file
    // grows forever and every save gets slower.
    const now = Date.now();
    let changed = false;
    for (const k of Object.keys(rt.settings.chatStates || {})) {
        const s = rt.settings.chatStates[k];
        if (!s || !s.touched || (now - s.touched) > STATE_TTL_MS) { delete rt.settings.chatStates[k]; changed = true; }
    }
    if (changed) saveSettings();
}

export function freshState() {
    return { arcs: [], marks: [], touched: Date.now() };
}

export function sanitizeArc(a) {
    a.id = a.id || ('arc' + Math.random().toString(36).slice(2, 9));
    a.title = String(a.title || '');
    a.summary = String(a.summary || '');
    a.anchors = Array.isArray(a.anchors) ? a.anchors : [];
    a.closed = !!a.closed;
    a.collapsed = a.collapsed !== false;
    return a;
}

export function loadState(chatId) {
    const id = chatId || getContext().chatId;
    if (!id) { rt.state = freshState(); rt.stateReady = false; return; }
    rt.currentChatId = id;
    rt.pendingChatId = null;
    const stored = rt.settings.chatStates[id];
    rt.state = stored ? Object.assign(freshState(), stored) : freshState();
    if (!Array.isArray(rt.state.arcs)) rt.state.arcs = [];
    if (!Array.isArray(rt.state.marks)) rt.state.marks = [];
    rt.state.arcs.forEach(sanitizeArc);
    rt.stateReady = true;
}

export function saveState() {
    if (!rt.stateReady || !rt.currentChatId) return;
    rt.state.touched = Date.now();
    rt.settings.chatStates[rt.currentChatId] = rt.state;
    saveSettings();
}

export function byId(id) {
    return (rt.state && Array.isArray(rt.state.arcs)) ? (rt.state.arcs.find(a => a.id === id) || null) : null;
}
