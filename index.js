import { getContext, extension_settings } from '../../../extensions.js';
import { eventSource, event_types, saveChatDebounced, saveSettingsDebounced, setExtensionPrompt, extension_prompt_roles } from '../../../../script.js';
import './suite-core.js';   // the suite's shared core: one seal for the floating buttons, the request queue, one "when and where"

/* ============================================================
   TAVERN DOORS
   Old stretches of a story do not need to be forgotten — they need to be
   seen at a lower resolution. An arc is a set of messages you pick by hand:
   they stay in the chat file and on your screen, they stop going to the
   model, and a dense factual summary takes their place at the position in
   the conversation where they used to be.
   ============================================================ */

const MODULE_NAME = 'tavern_doors';
const KEY_SOURCES = ['tavern_rpg_engine', 'rpg_phone', 'rpg_diary', 'rpg_map_engine', 'rpg_map', 'rpg_dungeons'];
const FALLBACK_URL = 'https://openrouter.ai/api/v1';
const STATE_TTL_MS = 1000 * 60 * 60 * 24 * 60;
const PROMPT_PREFIX = 'doors_arc_';

const defaultSettings = {
    enabled: true,
    language: 'ru',
    baseUrl: '', apiKey: '', model: '',
    temperature: 0.2,
    outputLang: 'auto',         // language of the summary itself
    summaryWords: 300,          // length target handed to the model
    maxDepth: 30,               // only used when the interceptor is off; see updateInjections
    useInterceptor: true,       // replace the messages in the prompt instead of injecting by depth
    chunkSize: 14,              // messages per extraction pass
    maxTokens: 1500,
    collapse: true,             // fold the messages of a closed arc away
    fade: true,                 // fade them instead of hiding outright
    debug: false,
    chatStates: {}
};

let settings = {};
let state = null;
let currentChatId = null;
let pendingChatId = null;
let stateReady = false;
let busy = false;

/* ---------- settings plumbing ---------- */
function loadSettings() {
    if (!extension_settings[MODULE_NAME]) extension_settings[MODULE_NAME] = {};
    settings = Object.assign({}, defaultSettings, extension_settings[MODULE_NAME]);
    if (!settings.chatStates || typeof settings.chatStates !== 'object') settings.chatStates = {};
}
function saveSettings() {
    extension_settings[MODULE_NAME] = settings;
    saveSettingsDebounced();
}
function pruneOldStates() {
    // Chat states outlive the chats themselves; without this the settings file
    // grows forever and every save gets slower.
    const now = Date.now();
    let changed = false;
    for (const k of Object.keys(settings.chatStates || {})) {
        const s = settings.chatStates[k];
        if (!s || !s.touched || (now - s.touched) > STATE_TTL_MS) { delete settings.chatStates[k]; changed = true; }
    }
    if (changed) saveSettings();
}

function freshState() { return { arcs: [], marks: [], touched: Date.now() }; }

function loadState(chatId) {
    const id = chatId || getContext().chatId;
    if (!id) { state = freshState(); stateReady = false; return; }
    currentChatId = id;
    pendingChatId = null;
    const stored = settings.chatStates[id];
    state = stored ? Object.assign(freshState(), stored) : freshState();
    if (!Array.isArray(state.arcs)) state.arcs = [];
    if (!Array.isArray(state.marks)) state.marks = [];
    state.arcs.forEach(sanitizeArc);
    stateReady = true;
}
function saveState() {
    if (!stateReady || !currentChatId) return;
    state.touched = Date.now();
    settings.chatStates[currentChatId] = state;
    saveSettings();
}
function sanitizeArc(a) {
    a.id = a.id || ('arc' + Math.random().toString(36).slice(2, 9));
    a.title = String(a.title || '');
    a.summary = String(a.summary || '');
    a.anchors = Array.isArray(a.anchors) ? a.anchors : [];
    a.closed = !!a.closed;
    a.collapsed = a.collapsed !== false;
    return a;
}

/* ---------- i18n ---------- */
const I18N = {
    en: {
        btn: 'Doors', title: 'Doors — story arcs',
        set_title: 'Doors (arc summaries)',
        set_enable: 'Enable module', set_lang: 'Language:', sec_api: 'Connection', sec_sum: 'Summaries', sec_place: 'Place in the prompt', sec_view: 'Look', src_phone: 'the Phone', src_diary: 'the Diary', src_map: 'the Map', src_dungeons: 'the Rabbit Hole',
        set_url: 'URL', set_key: 'API Key', set_model: 'Model',
        hint_keys: 'Leave empty and the key is taken from Tavern RPG Engine / Phone / Diary / Map.',
        note_borrow: 'Empty — the key is taken from {src}. Fill in both key and model to use your own.',
        warn_nokey: 'No API key — arcs can still be built and written by hand, but nothing will be summarised for you.',
        set_chunk: 'Messages per extraction pass:',
        hint_chunk: 'The arc is read in chunks of this size and the findings are merged. Smaller chunks catch more detail and cost more calls.',
        set_tokens: 'Summary length limit (tokens):',
        set_collapse: 'Fold closed arcs away in the chat',
        set_fade: 'Fade them instead of hiding them outright',
        set_button: 'Show the floating button',
        set_interceptor: 'Put summaries in place of the messages',
        hint_interceptor: 'The proper way: the arc\'s messages are taken out of the prompt and the summary stands exactly where they were — live messages, summary, live messages. Switch it off to fall back to depth injection, where every summary ends up above the whole history.',
        set_depth_cap: 'Never place a summary deeper than:',
        hint_depth_cap: 'Roughly how many chat messages your context actually holds. Ask for a depth beyond that and SillyTavern lifts the summary above the system instructions and the character card, which is worse than useless. 0 disables the cap.',
        set_words: 'Summary length (words):',
        set_outlang: 'Summary language:', lang_auto: 'Same as the interface',
        set_debug: 'Log to the browser console',
        mark: 'Mark for an arc', unmark: 'Remove the mark',
        mark_shift: 'shift-click marks the whole stretch',
        mark_tail: 'Mark the last', mark_go: 'Mark',
        rename: 'Rename', jump: 'Go to it in the chat', rename_ask: 'Name for this arc:',
        toast_range: 'Added {n} — {tot} marked in total',
        marked_none: 'Nothing is marked yet. Click the door on a message to mark it.',
        make: 'Build an arc from {n} marked', clear_marks: 'Clear marks',
        arc_untitled: 'Arc {n}',
        no_arcs: 'No arcs in this chat yet.',
        open: 'Open (back to the model)', close: 'Close (summary instead)',
        resummarize: 'Re-summarise', edit: 'Edit', del: 'Delete', save: 'Save', cancel: 'Cancel',
        expand: 'Show the messages', collapse: 'Fold the messages',
        arc_of: '{n} messages', closed_note: 'closed — the model sees the summary',
        open_note: 'open — the model sees every message',
        working: 'Reading the arc…', chunk_of: 'chunk {i} of {n}',
        toast_made: 'The arc is closed. The model now reads the summary.',
        toast_err: 'Could not summarise — check URL / key / model.',
        toast_nokey: 'No API key. The arc was created empty — write the summary by hand.',
        toast_del: 'The arc was removed and its messages are back.',
        toast_busy: 'Still working on the previous arc.',
        confirm_del: 'Remove this arc? The messages come back, the summary is lost.',
        no_summary: 'No summary yet — edit it by hand or re-summarise.',
        empty_ph: 'The summary the model will read instead of these messages…',
        overlap: 'Some of those messages already belong to another arc.',
        need_chat: 'Open a chat first.'
    },
    ru: {
        btn: 'Двери', title: 'Двери — арки истории',
        set_title: 'Двери (суммирование арок)',
        set_enable: 'Включить модуль', set_lang: 'Язык:', sec_api: 'Подключение', sec_sum: 'Саммари', sec_place: 'Место в промпте', sec_view: 'Вид', src_phone: 'Телефона', src_diary: 'Дневника', src_map: 'Карты', src_dungeons: 'Кроличьей норы',
        set_url: 'URL', set_key: 'API-ключ', set_model: 'Модель',
        hint_keys: 'Пусто — возьмётся ключ из Tavern RPG Engine / Телефона / Дневника / Карты.',
        note_borrow: 'Пусто — ключ берётся из {src}. Заполни ключ и модель, чтобы использовать свои.',
        warn_nokey: 'Нет API-ключа — арки собирать и писать вручную можно, но суммировать за тебя будет некому.',
        set_chunk: 'Сообщений на один проход:',
        hint_chunk: 'Арка читается кусками такого размера, потом находки сшиваются. Меньше кусок — больше деталей и больше запросов.',
        set_tokens: 'Предел длины саммари (токенов):',
        set_collapse: 'Сворачивать закрытые арки в чате',
        set_fade: 'Не прятать, а приглушать',
        set_button: 'Показывать плавающую кнопку',
        set_interceptor: 'Ставить саммари НА МЕСТО сообщений',
        hint_interceptor: 'Как и задумано: сообщения арки убираются из промпта, а саммари встаёт ровно туда, где они были — живые сообщения, саммари, живые сообщения. Выключи, чтобы вернуться к вставке по глубине, где все саммари собираются наверху.',
        set_depth_cap: 'Не ставить саммари глубже, чем:',
        hint_depth_cap: 'Примерно столько сообщений чата реально влезает в твой контекст. Если попросить глубину больше, таверна выносит саммари выше системных инструкций и карточки персонажа — модель читает пересказ раньше, чем узнаёт, кто эти люди. 0 — без ограничения.',
        set_words: 'Длина саммари (слов):',
        set_outlang: 'Язык саммари:', lang_auto: 'Как интерфейс',
        set_debug: 'Писать в консоль браузера',
        mark: 'Отметить в арку', unmark: 'Снять отметку',
        mark_shift: 'с Shift отмечает всю полосу',
        mark_tail: 'Отметить последние', mark_go: 'Отметить',
        rename: 'Переименовать', jump: 'Перейти к ней в чате', rename_ask: 'Название арки:',
        toast_range: 'Добавлено {n} — отмечено всего {tot}',
        marked_none: 'Пока ничего не отмечено. Кликни дверь на сообщении.',
        make: 'Собрать арку из {n} отмеченных', clear_marks: 'Снять отметки',
        arc_untitled: 'Арка {n}',
        no_arcs: 'В этом чате арок пока нет.',
        open: 'Открыть (вернуть модели)', close: 'Закрыть (вместо них саммари)',
        resummarize: 'Пересуммировать', edit: 'Править', del: 'Удалить', save: 'Сохранить', cancel: 'Отмена',
        expand: 'Показать сообщения', collapse: 'Свернуть сообщения',
        arc_of: 'сообщений: {n}', closed_note: 'закрыта — модель читает саммари',
        open_note: 'открыта — модель читает все сообщения',
        working: 'Читаю арку…', chunk_of: 'кусок {i} из {n}',
        toast_made: 'Арка закрыта. Модель теперь читает саммари.',
        toast_err: 'Не удалось суммировать — проверь URL / ключ / модель.',
        toast_nokey: 'Нет API-ключа. Арка создана пустой — напиши саммари вручную.',
        toast_del: 'Арка снята, сообщения вернулись.',
        toast_busy: 'Ещё занят предыдущей аркой.',
        confirm_del: 'Снять арку? Сообщения вернутся, саммари потеряется.',
        no_summary: 'Саммари пока нет — напиши вручную или пересуммируй.',
        empty_ph: 'Текст, который модель прочитает вместо этих сообщений…',
        overlap: 'Часть этих сообщений уже входит в другую арку.',
        need_chat: 'Сначала открой чат.'
    }
};
function t(key, vars) {
    const lang = settings.language === 'ru' ? 'ru' : 'en';
    let s = (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
    if (vars) for (const k of Object.keys(vars)) s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k]);
    return s;
}
function esc(x) {
    return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function outLang() {
    if (settings.outputLang === 'en') return 'English';
    if (settings.outputLang === 'ru') return 'Russian';
    return settings.language === 'ru' ? 'Russian' : 'English';
}
function dbg(...a) { if (settings.debug) console.log('[Doors]', ...a); }

/* ---------- API, borrowed exactly the way Bonds borrows it ---------- */
function isLocalEndpoint(url) {
    const u = String(url || '').toLowerCase();
    if (!u) return false;
    return /(^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)([:/]|$)/.test(u)
        || /:(5001|5000|8080|8000|1234|11434|5002)(\/|$)/.test(u)
        || /192\.168\.|10\.\d+\.|172\.(1[6-9]|2\d|3[01])\./.test(u);
}
/* An address you typed always wins. Borrowing used to take the neighbour's URL and
   model along with the key whenever your own pair was incomplete — so pointing this
   at LM Studio or KoboldCpp and leaving the key blank (neither needs one) quietly
   sent every request somewhere else, and it looked like it was working. A local
   endpoint needs no key, so a placeholder is used rather than a borrowed one. */
function borrowedRaw() {
    for (const src of KEY_SOURCES) {
        if (src === MODULE_NAME) continue;
        try {
            const x = extension_settings[src];
            if (x && x.apiKey && x.model) return { url: x.baseUrl, key: x.apiKey, model: x.model, from: src };
        } catch (e) { /* a neighbour with broken settings must not break us */ }
    }
    return { url: '', key: '', model: '', from: null };
}

/* OpenAI-style backends live under /v1. Leave that off — "http://localhost:1234" —
   and the request goes to /chat/completions, which LM Studio and KoboldCpp answer
   with "Unexpected endpoint or method". The segment is added when the address has
   no version in it at all, so ".../api/v1" and ".../v1" are left exactly as typed. */
function normalizeBase(url) {
    let u = String(url || '').trim().replace(/\s+/g, '');
    if (!u) return u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/(chat\/completions|completions|images|images\/generations|embeddings)$/i, '');
    if (!/\/v\d+($|\/)/i.test(u)) u += '/v1';
    return u;
}

function apiConf() {
    const own = String(settings.baseUrl || '').trim();
    const ownKey = String(settings.apiKey || '').trim();
    const ownModel = String(settings.model || '').trim();
    if (own) {
        const local = isLocalEndpoint(own);
        const b = (ownKey && ownModel) ? { key: '', model: '', from: null } : borrowedRaw();
        return {
            url: own,
            key: ownKey || (local ? 'local' : b.key),
            model: ownModel || (local ? '' : b.model),
            from: ownKey ? null : (local ? null : b.from)
        };
    }
    if (ownKey && ownModel) return { url: '', key: ownKey, model: ownModel, from: null };
    const b = borrowedRaw();
    return b.key ? b : { url: '', key: ownKey, model: ownModel, from: null };
}
function hasKey() { return !!apiConf().key; }
function borrowedFrom() { return apiConf().from; }

// Plain text out, not JSON: the extraction prompt asks for a written list of facts.
async function callAI(systemPrompt, userPrompt, maxTokens) {
    const c = apiConf();
    if (!c.key) throw new Error('no-key');
    const url = (normalizeBase(c.url) || FALLBACK_URL) + '/chat/completions';
    for (let i = 0; i < 2; i++) {
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${c.key.trim()}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: c.model,
                    messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
                    temperature: settings.temperature,
                    max_tokens: maxTokens,
                    max_completion_tokens: maxTokens
                })
            });
            if (response.status === 429 && i === 0) { await new Promise(r => setTimeout(r, 1500)); continue; }
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const data = await response.json();
            const out = (data.choices?.[0]?.message?.content || '').trim();
            if (!out) throw new Error('empty');
            return out;
        } catch (e) { if (i === 1) throw e; }
    }
}

/* ============================================================
   THE EXTRACTION PROMPT — supplied by the author, used verbatim.
   ============================================================ */
function extractSys(char, user) {
    return `You are a FACT EXTRACTOR, not a storyteller. Read this roleplay transcript chunk and list the HARD FACTS.
Focus character: "${char}". Player character: "${user}".
CRITICAL RULES:
- Write in NEUTRAL THIRD PERSON. Never write in a character's voice. No metaphors, no literary flourishes, no "the variable proved resilient" style. Plain, concrete, boring is CORRECT.
- Record WHAT HAPPENED and WHY, not how it felt. Feelings only as a short factual note ("X now trusts Y because Z").
- Never omit a concrete event because it seems minor.
You MUST capture, if present:
1. PREMISE & SECRETS — disguises, hidden identities, lies being maintained, and who knows (e.g. "X is posing as a man to attend the university; only Y knows").
2. HARD EVENTS — every physical event with cause and consequence: confinement, being locked in/imprisoned, injuries, fainting/loss of consciousness AND ITS CAUSE, violence, traps, illness, rescues, escapes.
3. OBLIGATIONS — debts (amount, TO WHOM, HOW it was incurred, HOW it must be repaid), bargains, oaths, threats, blackmail, contracts.
4. RULES & PERMISSIONS — what a character forbade, allowed, ordered or conceded to another, and any conditions attached.
5. STATED PLANS & INTENTIONS — what a character plans to do with/to another, openly or privately.
6. RELATIONSHIPS — who feels what toward whom and the concrete reason.
7. PLACES, ITEMS, GIFTS — what changed hands, from whom to whom, and why.

Output terse factual bullets, no headings, no preamble, in ${outLang()}.`;
}

/* The second pass — the one that actually writes the summary. Modelled on the
   diary's memory prompt, because that is the one whose output reads like a
   summary rather than a filing cabinet: flowing neutral text, no headings, no
   bullets, no markdown, and a length the author sets. */
function reduceSys(char, user) {
    const words = Math.max(60, Math.min(1200, parseInt(settings.summaryWords, 10) || 300));
    return 'You write the record of one ARC of a roleplay, from the extracted facts below, so that the story can go on WITHOUT the original messages and nothing is lost.\n'
        + 'Focus character: "' + char + '". Player character: "' + user + '".\n\n'
        + 'ABSOLUTELY CRITICAL: do NOT write in a character\'s voice and do NOT write literary prose. "She has proven more resilient than anticipated; I am calibrating my finest tool" is a FAILURE — it keeps the mood and loses the plot. Write NEUTRAL, THIRD-PERSON, CONCRETE text. If a fact and a feeling compete for space, KEEP THE FACT.\n\n'
        + 'State explicitly, where applicable:\n'
        + '- The premise and any disguise or secret, and who knows.\n'
        + '- Every hard event with cause and consequence: who was confined where and why; injuries; who lost consciousness AND FROM WHAT; violence; escapes.\n'
        + '- Every debt or obligation: amount, to whom, how it was incurred, how it must be repaid.\n'
        + '- Every rule, prohibition and permission a character imposed or granted, with conditions.\n'
        + '- Plans and intentions a character has FOR another, including hidden ones.\n'
        + '- Where the characters stand with each other and the concrete reasons.\n'
        + '- Where the arc ends: the place, the situation, who is with whom.\n\n'
        + 'FORMAT — this is read as continuous prose inside a chat, not as a document:\n'
        + '- NO markdown of any kind. No asterisks, no bold, no headings, no bullet points, no numbered lists, no arrows.\n'
        + '- NO label-and-colon entries. Never start a line with a name, a category or a topic followed by a colon.\n'
        + '  FAILURE: "Jenny: a Russian refugee who hides her accent. William: poses as a professor. Confinement: he locked her in the carriage."\n'
        + '  CORRECT: "Jenny is a Russian refugee newly hired by MI6 and hides her accent. William, who poses as a professor, strangled Lord Harrington in an alley; Jenny witnessed it and shot him in the shoulder, and he forced her into a carriage and tied her wrists."\n'
        + '- Every fact must sit inside a full sentence with a subject and a verb. Facts about the same person or the same event belong in the SAME sentence or paragraph, not in separate entries.\n'
        + '- Plain paragraphs of plain sentences. Chronological.\n'
        + '- Merge duplicates. Do NOT restate the same event twice.\n'
        + '- Add nothing that is not in the facts below. No interpretation, no foreshadowing.\n\n'
        + 'Return ONLY the text, about ' + words + ' words, in ' + outLang() + '. No preamble, no title.';
}

// Models leak markdown even when told not to. Strip it rather than argue.
function stripMarkdown(txt) {
    return String(txt || '')
        .replace(/\r/g, '')
        .replace(/^\s*#{1,6}\s*/gm, '')          // headings
        .replace(/\*\*(.+?)\*\*/g, '$1')          // bold
        .replace(/(^|\s)\*(\S[^*]*?)\*(?=\s|$)/g, '$1$2')   // italics
        .replace(/^\s*[*+•\u2022-]\s+/gm, '')     // bullets
        .replace(/^\s*\d+\.\s+/gm, '')           // numbered lists
        .replace(/\$?\\rightarrow\$?/g, '→')      // latex arrows the models like
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/* ============================================================
   ANCHORS
   Message ids are array indexes and they shift when something above is
   deleted. Each anchor therefore carries a fingerprint, and a shifted arc
   re-finds itself instead of silently pointing at the wrong scene.
   ============================================================ */
function sigOf(msg) {
    const s = (msg?.name || '') + '|' + String(msg?.mes || '').slice(0, 60);
    let h = 0;
    for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
    return String(h);
}
function anchorFor(chat, i) { return { i, sig: sigOf(chat[i]) }; }

function resolveAnchor(chat, a) {
    if (!a) return -1;
    if (chat[a.i] && sigOf(chat[a.i]) === a.sig) return a.i;
    for (let d = 1; d <= 40; d++) {                       // it moved; look outward
        const lo = a.i - d, hi = a.i + d;
        if (lo >= 0 && chat[lo] && sigOf(chat[lo]) === a.sig) return lo;
        if (hi < chat.length && chat[hi] && sigOf(chat[hi]) === a.sig) return hi;
    }
    return -1;
}
function arcIndexes(arc, chat) {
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
function arcOf(i, chat) {
    return state.arcs.find(a => arcIndexes(a, chat).includes(i)) || null;
}

/* ============================================================
   HIDING
   The same flag SillyTavern's own /hide uses. The previous value is recorded
   so that reopening an arc restores exactly what was there before, including
   messages that were already hidden for other reasons.
   ============================================================ */
function hideMessage(msg) {
    if (!msg) return;
    if (!msg.extra) msg.extra = {};
    if (msg.extra.doorsHidden) return;
    msg.extra.doorsHidden = true;
    msg.extra.doorsPrev = !!msg.is_system;
    msg.is_system = true;
}
function showMessage(msg) {
    if (!msg || !msg.extra || !msg.extra.doorsHidden) return;
    msg.is_system = !!msg.extra.doorsPrev;
    delete msg.extra.doorsHidden;
    delete msg.extra.doorsPrev;
}
function applyArcVisibility() {
    const chat = getContext().chat || [];
    // First reopen everything we ever closed, then close what is currently closed.
    // Cheaper to reason about than tracking deltas, and self-healing after edits.
    chat.forEach(showMessage);
    // With the interceptor doing the work, the messages must stay UNhidden: it needs
    // to find them in the prompt array to take them out and put the summary in their
    // place. They are still folded away on screen — that is CSS, not this flag.
    if (!settings.useInterceptor) {
        state.arcs.forEach(arc => {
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
let injectedKeys = [];
function visibleAfter(chat, lastIdx) {
    let n = 0;
    for (let i = lastIdx + 1; i < chat.length; i++) {
        const m = chat[i];
        if (!m || m.is_system) continue;
        n++;
    }
    return n;
}
function updateInjections() {
    injectedKeys.forEach(k => setExtensionPrompt(k, '', 0, 0, false));
    injectedKeys = [];
    if (!settings.enabled || !stateReady) return;
    // The interceptor puts the summary into the prompt itself; injecting it as well
    // would send every summary twice.
    if (settings.useInterceptor) return;
    const chat = getContext().chat || [];

    // Arcs are placed oldest first, so that clamping below can keep them in order.
    const live = state.arcs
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
    const cap = Math.max(0, Math.min(200, parseInt(settings.maxDepth, 10) || 0));
    let ceiling = cap;

    live.forEach(({ arc, raw }) => {
        let depth = raw;
        if (cap > 0 && depth > ceiling) depth = ceiling;
        ceiling = Math.max(0, depth - 1);

        const key = PROMPT_PREFIX + arc.id;
        const head = arc.title ? `[${arc.title}]` : '[Earlier in this story]';
        const text = `\n${head}\n${arc.summary}\n`;
        setExtensionPrompt(key, text, 2, depth, false, extension_prompt_roles.SYSTEM);
        injectedKeys.push(key);
        dbg('inject', arc.title, 'depth', depth, raw !== depth ? '(capped from ' + raw + ')' : '');
    });
}

/* ============================================================
   SUMMARISING
   ============================================================ */
function transcriptOf(chat, idx) {
    return idx.map(i => {
        const m = chat[i];
        if (!m) return '';
        return `${m.name || (m.is_user ? 'User' : 'Character')}: ${String(m.mes || '').trim()}`;
    }).filter(Boolean).join('\n\n');
}

async function summarizeArc(arc, onProgress) {
    const ctx = getContext();
    const chat = ctx.chat || [];
    const idx = arcIndexes(arc, chat);
    if (!idx.length) return '';

    const user = ctx.name1 || 'User';
    // Whoever speaks most in the arc is the one the extractor should focus on.
    const counts = {};
    idx.forEach(i => { const m = chat[i]; if (m && !m.is_user && m.name) counts[m.name] = (counts[m.name] || 0) + 1; });
    const char = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || ctx.name2 || 'Character';

    const size = Math.max(4, Math.min(40, parseInt(settings.chunkSize, 10) || 14));
    const chunks = [];
    for (let i = 0; i < idx.length; i += size) chunks.push(idx.slice(i, i + size));

    const parts = [];
    for (let c = 0; c < chunks.length; c++) {
        if (onProgress) onProgress(c + 1, chunks.length);
        const body = transcriptOf(chat, chunks[c]);
        const out = await callAI(extractSys(char, user), body, settings.maxTokens);
        parts.push(out);
    }
    // The reduce pass runs even for a single chunk: raw extracted facts are not a
    // summary, and it is the second pass that turns them into one.
    if (onProgress) onProgress(chunks.length, chunks.length, true);
    const joined = parts.length === 1
        ? parts[0]
        : parts.map((p, i) => `--- EXTRACT ${i + 1} of ${parts.length} ---\n${p}`).join('\n\n');
    const words = Math.max(60, Math.min(1200, parseInt(settings.summaryWords, 10) || 300));
    const out = await callAI(reduceSys(char, user), joined, Math.round(words * 2.2) + 200);
    return stripMarkdown(out);
}

/* ============================================================
   ARC OPERATIONS
   ============================================================ */
function makeArc() {
    const chat = getContext().chat || [];
    const marks = (state.marks || []).filter(i => chat[i]).sort((a, b) => a - b);
    if (!marks.length) return null;
    if (marks.some(i => arcOf(i, chat))) { toastr.warning(t('overlap')); return null; }

    const arc = sanitizeArc({
        id: 'arc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        title: t('arc_untitled', { n: state.arcs.length + 1 }),
        anchors: marks.map(i => anchorFor(chat, i)),
        summary: '', closed: false, collapsed: true
    });
    state.arcs.push(arc);
    state.marks = [];
    saveState();
    return arc;
}

async function buildAndClose(arc) {
    if (busy) { toastr.info(t('toast_busy')); return; }
    if (!hasKey()) {
        toastr.warning(t('toast_nokey'));
        arc.closed = true; applyArcVisibility(); saveState(); updateInjections(); renderAll();
        return;
    }
    busy = true;
    renderAll();
    try {
        arc.summary = await summarizeArc(arc, (i, n) => {
            const el = document.querySelector(`.doors-divider[data-arc="${esc(arc.id)}"] .doors-progress`);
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
        busy = false;
        applyArcVisibility();
        saveState();
        updateInjections();
        renderAll();
    }
}

function setClosed(arc, closed) {
    arc.closed = !!closed;
    applyArcVisibility();
    saveState();
    updateInjections();
    renderAll();
}
function deleteArc(arc) {
    const i = state.arcs.indexOf(arc);
    if (i >= 0) state.arcs.splice(i, 1);
    applyArcVisibility();
    saveState();
    updateInjections();
    renderAll();
    toastr.info(t('toast_del'));
}
// Shift-click fills everything between the nearest existing mark and this one.
// Marking forty messages one at a time is the single most tiring part of building
// an arc, and an arc is almost always a contiguous stretch anyway.
function markRange(i) {
    const chat = getContext().chat || [];
    if (!state.marks.length) { toggleMark(i); return; }
    let anchor = state.marks[0];
    state.marks.forEach(m => { if (Math.abs(m - i) < Math.abs(anchor - i)) anchor = m; });
    const lo = Math.min(anchor, i), hi = Math.max(anchor, i);
    let added = 0;
    for (let k = lo; k <= hi; k++) {
        const m = chat[k];
        if (!m || m.is_user && false) continue;      // user lines belong in the arc too
        if (!m || arcOf(k, chat)) continue;          // already inside another arc
        if (!state.marks.includes(k)) { state.marks.push(k); added++; }
    }
    saveState(); renderAll();
    // Report BOTH numbers. Saying only how many were added reads as a miscount when
    // something was already marked: "42" against an arc of 43 looks like a lost message.
    if (added) toastr.info(t('toast_range', { n: added, tot: state.marks.length }));
}

// "Everything from here to the end" — the usual shape of a fresh arc.
function markTail(n) {
    const chat = getContext().chat || [];
    const from = Math.max(0, chat.length - Math.max(1, n));
    let added = 0;
    for (let k = from; k < chat.length; k++) {
        const m = chat[k];
        if (!m || arcOf(k, chat)) continue;
        if (!state.marks.includes(k)) { state.marks.push(k); added++; }
    }
    saveState(); renderAll();
    toastr.info(t('toast_range', { n: added, tot: state.marks.length }));
}

function toggleMark(i) {
    const chat = getContext().chat || [];
    if (arcOf(i, chat)) return;
    const at = state.marks.indexOf(i);
    if (at >= 0) state.marks.splice(at, 1); else state.marks.push(i);
    saveState();
    renderAll();
}

/* ============================================================
   RENDERING
   ============================================================ */
function messageEl(i) { return document.querySelector(`#chat .mes[mesid="${i}"]`); }

function renderMarks() {
    const chat = getContext().chat || [];
    document.querySelectorAll('#chat .mes[mesid]').forEach(el => {
        const i = parseInt(el.getAttribute('mesid'), 10);
        if (isNaN(i)) return;
        const arc = arcOf(i, chat);
        const marked = state.marks.includes(i);

        el.classList.toggle('doors-marked', marked && !arc);
        el.classList.toggle('doors-in-arc', !!arc);
        el.classList.toggle('doors-closed', !!(arc && arc.closed));
        el.classList.toggle('doors-folded', !!(arc && arc.closed && arc.collapsed && settings.collapse));
        el.classList.toggle('doors-faded', !!(arc && arc.closed && settings.fade && !(arc.collapsed && settings.collapse)));

        // the door button lives with the other message buttons
        const bar = el.querySelector('.mes_buttons');
        if (bar && !bar.querySelector('.doors-mark-btn')) {
            const b = document.createElement('div');
            b.className = 'mes_button doors-mark-btn fa-solid fa-door-closed';
            b.title = t('mark') + ' — ' + t('mark_shift');
            b.addEventListener('click', (e) => {
                e.stopPropagation();
                if (e.shiftKey) markRange(i); else toggleMark(i);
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

function dividerHtml(arc, count) {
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

function renderDividers() {
    const chat = getContext().chat || [];
    const live = new Set();

    state.arcs.forEach(arc => {
        const idx = arcIndexes(arc, chat);
        if (!idx.length) return;
        const host = messageEl(idx[0]);
        if (!host) return;                       // that stretch is not on screen right now
        live.add(arc.id);

        let div = document.querySelector(`.doors-divider[data-arc="${esc(arc.id)}"]`);
        if (!div) {
            div = document.createElement('div');
            div.className = 'doors-divider';
            div.setAttribute('data-arc', arc.id);
            host.insertAdjacentElement('beforebegin', div);
        } else if (div.nextElementSibling !== host) {
            host.insertAdjacentElement('beforebegin', div);   // messages moved; follow them
        }
        div.classList.toggle('doors-div-closed', arc.closed);
        div.classList.toggle('doors-div-busy', busy);
        div.innerHTML = dividerHtml(arc, idx.length);
        bindDivider(div, arc);
    });

    document.querySelectorAll('.doors-divider').forEach(d => {
        if (!live.has(d.getAttribute('data-arc'))) d.remove();
    });
}

function bindDivider(div, arc) {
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

function panelHtml() {
    const marks = state.marks.length;
    const arcs = state.arcs;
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

function renderPanel() {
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
    p.querySelector('.doors-clear')?.addEventListener('click', () => { state.marks = []; saveState(); renderAll(); });
    p.querySelectorAll('.doors-item').forEach(it => {
        it.querySelector('.doors-rename')?.addEventListener('click', () => {
            const arc = state.arcs.find(a => a.id === it.getAttribute('data-arc'));
            if (!arc) return;
            const name = prompt(t('rename_ask'), arc.title);
            if (name === null) return;
            arc.title = String(name).trim() || arc.title;
            saveState(); updateInjections(); renderAll();
        });
        it.querySelector('.doors-jump')?.addEventListener('click', () => {
            const d = document.querySelector(`.doors-divider[data-arc="${it.getAttribute('data-arc')}"]`);
            if (d) d.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    });
}

let renderTimer = null;
function renderAll() { clearTimeout(renderTimer); renderTimer = setTimeout(doRender, 60); }
function doRender() {
    if (!settings.enabled || !stateReady) {
        document.querySelectorAll('.doors-divider').forEach(d => d.remove());
        return;
    }
    try { renderMarks(); renderDividers(); renderPanel(); }
    catch (e) { console.error('[Doors] render failed:', e); }
}

/* ---------- settings drawer ---------- */
function settingsHtml() {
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

function setupUI() {
    $('.doors-settings').remove();
    $('#extensions_settings').append(settingsHtml());
    $('.doors-drawer-toggle').on('click', function () {
        $(this).next().slideToggle();
        $(this).find('.inline-drawer-icon').toggleClass('down up');
    });

    const chk = (sel, key, after) => $(sel).prop('checked', !!settings[key]).on('change', function () {
        settings[key] = this.checked; saveSettings(); if (after) after();
    });
    const txt = (sel, key, after) => $(sel).val(settings[key]).on('change', function () {
        settings[key] = $(this).val(); saveSettings(); if (after) after();
    });
    const num = (sel, key, lo, hi) => $(sel).val(settings[key]).on('change', function () {
        const v = parseInt($(this).val(), 10);
        settings[key] = Math.max(lo, Math.min(hi, isNaN(v) ? defaultSettings[key] : v));
        $(this).val(settings[key]); saveSettings();
    });

    // the source's name in the screen's own language (it was always Russian, on the English screen too)
    const SRC = { tavern_rpg_engine: 'Tavern RPG Engine', rpg_phone: t('src_phone'), rpg_diary: t('src_diary'), rpg_map: t('src_map'), rpg_map_engine: t('src_map'), rpg_dungeons: t('src_dungeons') };
    const refreshKey = () => {
        const from = borrowedFrom();
        $('#doors-nokey-warn').toggle(!hasKey());
        $('#doors-borrow').toggle(!!from).find('span').text(t('note_borrow', { src: SRC[from] || from }));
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
    $('#doors-outlang').val(settings.outputLang || 'auto').on('change', function () {
        settings.outputLang = $(this).val(); saveSettings();
    });
    $('#doors-lang').val(settings.language || 'ru').on('change', function () {
        settings.language = $(this).val(); saveSettings(); setupUI(); renderAll();
    });
    refreshKey();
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
let interceptorRan = 0;

globalThis.TavernDoors_intercept = async function (chat) {
    try {
        if (!settings.enabled || !settings.useInterceptor || !stateReady) return;
        if (!Array.isArray(chat) || !chat.length) return;
        const arcs = (state.arcs || []).filter(a => a.closed && a.summary);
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
        interceptorRan = Date.now();
    } catch (e) {
        console.error('[Doors] interceptor failed:', e);
    }
};

/* ============================================================
   BRIDGE — the same CRUD the panel uses, reachable from other modules
   and from the console. Every call saves, re-hides and re-aims the
   injections, so nothing can be left half-applied.
   ============================================================ */
function byId(id) { return state.arcs.find(a => a.id === id) || null; }
window.DOORS = {
    available: true,
    marks: () => (state ? state.marks.slice() : []),
    mark: (i) => { if (!stateReady) return false; toggleMark(Number(i)); return true; },
    clearMarks: () => { if (!stateReady) return false; state.marks = []; saveState(); renderAll(); return true; },
    arcs: () => (state ? state.arcs.map(a => ({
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

/* ---------- chat observer: SillyTavern rebuilds message bodies constantly ---------- */
let observer = null;
function observeChat() {
    const chatEl = document.getElementById('chat');
    if (!chatEl) return;
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => renderAll());
    observer.observe(chatEl, { childList: true, subtree: false });
}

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
        stateReady = false; currentChatId = null; pendingChatId = chatIdArg || null;
        state = freshState();
        setTimeout(() => {
            try {
                loadState(pendingChatId || getContext().chatId);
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
