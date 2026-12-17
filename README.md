# 🚪 Tavern Doors

<p>
<img width="2720" height="1530" alt="Gemini_Generated_Image_445e81d9a4316ef5" src="https://github.com/user-attachments/assets/ed2b7fd5-0afd-4eb5-aa70-1c4ae160c4e1" />
</p>

A SillyTavern extension that lets you select any part of your roleplay, fold it into a compact factual summary, and keep that summary exactly where the original messages were.

Nothing is deleted. Nothing is summarized automatically. **You choose what closes and when.**

**Version 1.2.0**

## 🤔 The problem

Long roleplays eventually fill the context with old scenes that still matter, but no longer need to be kept word-for-word.

Automatic summarizers decide when to compress them. Deleting messages loses their details. Lorebooks aren't tied to a specific moment in the story.

Tavern Doors lets you decide which finished scenes, conversations, or entire story arcs should become memory.

<img width="494" height="477" alt="Screenshot_18" src="https://github.com/user-attachments/assets/7e45b900-5da5-4948-a28a-578e7401668a" />
<img width="1081" height="498" alt="Screenshot_17" src="https://github.com/user-attachments/assets/5e300f13-71ae-4f90-ae8b-a95327cff60e" />



## ✨ What it does

* 🖱️ **You choose the scene.** Click the door icon on a message to mark it. Shift-click selects the whole stretch between two messages, or mark a specific number of recent messages at once.
* 🚪 **Fold it into an arc.** The original messages are removed from the active context but remain safely stored in the chat. They can be shown dimmed or folded away.
* 📝 **The summary stays in place.** Live messages and summaries remain in chronological order: live → summary → live → summary.
* ↩️ **Fully reversible.** Open an arc and all original messages return untouched.
* ✏️ **Edit the memory yourself.** Summaries can be renamed, rewritten, re-summarized, or deleted at any time.

## 📉 What it saves

A finished scene can shrink from thousands of tokens to a few hundred while keeping the facts that matter.

This also helps the model use old information more reliably. Important details scattered across dozens of messages are easier to miss than the same information gathered into one dense summary.

## 🧾 What gets preserved

The summarizer focuses on facts that can affect future roleplay:

* secrets and disguises
* physical events and their consequences
* debts and agreements
* rules and permissions
* stated intentions
* relationships and changes between characters
* important objects and exchanges
* other events that changed the state of the story

The result is written as neutral, chronological prose without character voice or unnecessary decoration.

## 🔧 How it works

Tavern Doors uses two passes.

**1. Extraction**
The selected arc is processed in chunks and important facts are extracted.

**2. Writing**
Those facts are combined into one continuous summary.

This makes long scenes easier to compress without losing small details that may become important much later.

Every prompt is editable in the settings, with a **Restore Default** button for each one.

## ⚙️ Settings

* 📏 **Summary length** — set the target length in words. Default: 300.
* 🗣️ **Language** — follow the interface language or choose one manually.
* ✂️ **Chunk size** — controls how many messages are processed in each extraction pass.
* ✏️ **Full editing** — rename, edit, re-summarize, open, or delete any arc.
* 🎯 **Anchors** — each arc keeps a fingerprint of its original messages so it can find the correct location even after earlier messages are removed.
* 🔑 **API** — use your own OpenAI-compatible endpoint, borrow the API settings from Tavern RPG Engine.

## 💡 Tips

**Fold finished scenes, not simply old ones.**
If a scene is already outside the model's context, folding it won't save anything. Folding a scene that is still taking up context space can bring much older messages back into view.

**Keep recent messages live.**
The model benefits from having the latest part of the conversation in full detail, including tone, rhythm and the immediate situation.

**Give arcs meaningful names.**
A name like `The Investigation` is more useful than `Arc 1`.

**Check the summary.**
Once an arc is folded, the summary becomes the model's version of those events. Read it once and edit anything important that was missed.
