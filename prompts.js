import { rt, outLang } from './state.js';

/* ============================================================
   THE EXTRACTION PROMPT — supplied by the author, used verbatim.
   ============================================================ */
export function extractSys(char, user) {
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
export function reduceSys(char, user) {
    const words = Math.max(60, Math.min(1200, parseInt(rt.settings.summaryWords, 10) || 300));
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
export function stripMarkdown(txt) {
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
