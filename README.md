# Pocket Grimoire — 100% Offline Solo RPG

**Play Live:** https://jtrenholm.github.io/solo_dungeon_offline/

Pocket Grimoire is a standalone Progressive Web App (PWA) solo tabletop RPG built for mobile browsers and Airplane Mode. Once installed and cached, it runs with **zero Wi-Fi, zero API keys, zero backend servers, and zero monthly costs**.

---

## Core Architecture

Most AI RPG tools rely on cloud APIs and let the language model hallucinate inventory, health, or combat rules. Pocket Grimoire separates simulation from narration:

* **Deterministic Code Brain:** Strict TypeScript/JavaScript tracks locations, lighting, noise, cover, supplies, physical wounds, NPC armed status, faction clocks, and dice math. Nothing drifts, duplicates, or gets forgotten.
* **Optional Local AI Storyteller (WebGPU):** Uses `@mlc-ai/web-llm` to run a compact local model directly on your device (`Llama-3.2-1B-Instruct-q4f16_1-MLC` or `Qwen3-1.7B-q4f16_1-MLC`). The model never touches math or game state—it only writes grounded, second-person narrative prose from the Code Brain's exact turn results.
* **Built-In Offline Fallback Mode:** Plays immediately with zero model downloads using a combinatorial, cause-and-effect narrative engine for instant battery-saving sessions.
* **True Airplane Mode:** Zero external CDNs, remote fonts, or external audio/image files. All styles, SVG visuals, procedural Web Audio SFX, and IndexedDB saves live locally on your device via a Service Worker.

---

## Features

* **Open-World Sandbox & Zero Plot Armor:** Procedurally generates an interconnected 8–10 location web with active hazards and off-screen faction movement. Every NPC can be allied with, robbed, betrayed, or killed—fallen characters drop physical clues and trigger power vacuums so the campaign evolves instead of soft-locking.
* **Pure Freeform Play & Manual Dice:** Type whatever you want to do with a **Careful / Standard / Desperate** approach toggle. Risky moves pause at an interactive dice tray (`d100`, `2d6`, or `d20`) with a 1-tap Skill Switcher, honest modifier breakdowns, and optional **Devil's Bargains** on failed rolls.
* **Concrete Wounds & Legacy Graveyard:** Track physical trauma (bleeding, cracked ribs, shattered limbs) and real supply scarcity. Characters who fall in Permadeath leave behind a Graveyard Epitaph and Legacy record whose gear or fallout can surface in future runs.
* **Character Creator & Visual vs. Text Mode:** Build characters with 6 genre-agnostic skills (*Brawn, Agility, Grit, Wits, Craft, Nerve*), perks, flaws, and an optional layered SVG avatar. Toggle **Visual Gameplay** for an animated SVG tactical play board, or switch to **Text-Only Mode** for a clean thriller-novel feed with tap-to-skip typewriter pacing.
* **4 Bundled World Packs + Custom Premise:**
  * *Void-Reaver Hijack* (Spaceship Pirate Takeover)
  * *1777: Shadows of New York* (Colonial Spy Thriller)
  * *The Sunken Reliquary* (Flooded Gothic Dungeon)
  * *Rustbelt Salvage* (Wasteland Scavenge)
* **4 Decoupled Rulesets + Custom Builder:** Pair any world with *Gritty Realism*, *Pulp & Heroic*, *Survival Horror*, *Hustle & Heat*, or build your own ruleset.
* **Modular JSON Vault & Themes:** Import and export Characters, Worlds, Rulesets, and Saves as `.json` files, reuse surviving characters across campaigns, and switch between 5 built-in color palettes (*Noir Slate*, *Phosphor Green*, *Amber CRT*, *Bone & Ink*, *Bloodline*).

---

## Install & Play Offline (Mobile Chrome)

1. Open **https://jtrenholm.github.io/solo_dungeon_offline/** in Chrome.
2. Open the browser menu and tap **Add to Home Screen / Install app**.
3. Launch Pocket Grimoire from your Home Screen icon.
4. *(Optional)* Open **Menu → Settings** on Wi-Fi to download and cache a local WebGPU AI model until it reads **Offline Ready**.
5. Switch on **Airplane Mode**—your app shell, saves, procedural audio, and cached local model all run 100% offline.

---

## Local Development

```bash
git clone [https://github.com/JTrenholm/solo_dungeon_offline.git](https://github.com/JTrenholm/solo_dungeon_offline.git)
cd solo_dungeon_offline
npm install   # or: bun install
npm run dev   # or: bun run dev
