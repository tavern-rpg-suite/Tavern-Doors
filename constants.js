export const VERSION = '1.2.0';
export const MODULE_NAME = 'tavern_doors';
export const KEY_SOURCES = ['tavern_rpg_engine', 'rpg_phone', 'rpg_diary', 'rpg_map_engine', 'rpg_map', 'rpg_dungeons'];
export const FALLBACK_URL = 'https://openrouter.ai/api/v1';
export const STATE_TTL_MS = 1000 * 60 * 60 * 24 * 60;
export const PROMPT_PREFIX = 'doors_arc_';

export const defaultSettings = {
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
