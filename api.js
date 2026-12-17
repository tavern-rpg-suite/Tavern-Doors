import { extension_settings } from '../../../extensions.js';
import { MODULE_NAME, KEY_SOURCES, FALLBACK_URL } from './constants.js';
import { rt } from './state.js';

/* ---------- API, borrowed exactly the way Bonds borrows it ---------- */
export function isLocalEndpoint(url) {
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
export function borrowedRaw() {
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
export function normalizeBase(url) {
    let u = String(url || '').trim().replace(/\s+/g, '');
    if (!u) return u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/(chat\/completions|completions|images|images\/generations|embeddings)$/i, '');
    if (!/\/v\d+($|\/)/i.test(u)) u += '/v1';
    return u;
}

export function apiConf() {
    const own = String(rt.settings.baseUrl || '').trim();
    const ownKey = String(rt.settings.apiKey || '').trim();
    const ownModel = String(rt.settings.model || '').trim();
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

export function hasKey() { return !!apiConf().key; }
export function borrowedFrom() { return apiConf().from; }

// Plain text out, not JSON: the extraction prompt asks for a written list of facts.
export async function callAI(systemPrompt, userPrompt, maxTokens) {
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
                    temperature: rt.settings.temperature,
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
