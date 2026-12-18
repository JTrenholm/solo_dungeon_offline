# Pocket Grimoire (V4)

**A 100% offline-first, tactile solo tabletop RPG simulation engine and Progressive Web App.**  
Deterministic living worlds, d100 roll-under resolution, open-ended text input with zero outcome-forcing, and true permadeath legacy—all running locally in your browser with no backend, no API keys, and zero plot armor.

[**Play Live on GitHub Pages**](https://jtrenholm.github.io/solo_rpg/)

---

## What Makes It Different

Most solo RPG apps either force you into rigid multiple-choice menus or hand the entire game to a cloud LLM that hallucinates stats, forgets inventory, and hands out free wins. Pocket Grimoire separates **simulation physics** from **player intent**:

* **50-Tick Pre-Simulated Living History:** Before Turn 1 begins, autonomous factions scheme, bribe, stage coups, seize territory, and leave behind physical evidence with real provenance (`originEventId`), grudges, and localized rumors. Every turn you take ticks the off-screen world forward.
* **Attempt-Only Stimulus Brain:** Type any freeform action. A deterministic **Clause & Role Firewall** strips forced outcomes (*"so they kill each other"*) and negations (*"without firing"*), binds live entities, and classifies your attempt using a zero-download trained 10-class linear model (`brainWeights.json`) with optional local WASM semantic embeddings (`all-MiniLM-L6-v2`).
* **Zero-Surprise Pre-Roll Contracts:** Before a single die rolls, the engine type-checks physical reality (room presence, weapon gear, proof-gated blackmail, reflexive self-targeting) and displays your exact odds, modifiers, and **Fail-Forward** stakes.
* **No Plot Armor & True Permadeath Legacy:** Hit `0` Vitality and your character dies permanently—dropping their carried gear as a physical stash on the map, advancing the world through a 15-tick Legacy Time-Skip, and letting you spawn a successor into the exact same mutated world.

---

## Core Features

### 7 Living World Blueprints & Dynamic 3D Visual Trackers
Each world features 12–15 connected districts, competing factions, escalating pressure clocks, era-matched clues, and bespoke 3D-shaded SVG HUD widgets that react live to your actions:

| World Blueprint | Pacing | Signature Mechanics & Visual Trackers |
| :--- | :--- | :--- |
| **Caldera Vice** *(Modern Crime Thriller)* | Chronicle | Clean vs. Dirty Cash Ledger (with Laundering) · Police Heat Lightbar |
| **The Deep Reliquary** *(Fantasy Dungeon World)* | Chronicle | 3D Torchlight & Essence Vial · Delve Depth Pressure Gauge |
| **Helios Drift** *(Open-World Sci-Fi)* | Chronicle | Titanium Ship Fuel & Hull Integrity Plasma Cell Bars |
| **Suncoast Metro** *(Open-World Good/Bad Sandbox)* | Chronicle | 3D Police Badge ↔ Burnished Skull Alignment Scale · 5 Metallic Wanted Stars |
| **Glass Protocol** *(Hitman Spy Thriller)* | Pressure Cooker | Laminated Cover Integrity Clearance Badge · Silent Rating Gauge |
| **Zero Hour: Kestrel Line** *(Urgent War Countdown)* | Pressure Cooker | Riveted Brass 30-Tick Doomsday Clock · Frontline Hold Scale |
| **Aether & Brass** *(High-Magic Steampunk Society)* | Chronicle | 3D Arcane Essence Vial · Aether Instability Pressure Gauge |

### Create Your Own World (Blueprint Modder)
Remix any of the 7 locked-chassis worlds without breaking simulation physics:
* Tune pacing (`Chronicle` vs. `Pressure Cooker`), clock speed (`Slow` / `Normal` / `Fast`), and Permadeath Legacy.
* **Cross-Genre Gear & Ability Pools:** Mix and match 45+ global registry items across 7 eras (*Modern, Fantasy, Sci-Fi, Espionage, Warfront, Steampunk, Arcane*)—e.g., enable Arcane gear inside Modern Crime for instant Urban Fantasy.
* Rename factions and districts, pin up to **5 custom NPCs** straight into the 50-tick simulation, and export/import shareable `.grimoire.json` blueprints offline.

### Character Forge & Zoom-Tier Progression
* **5 Genre-Fluid Archetypes + Custom Mix-and-Match:** *Phantom*, *Enforcer*, *Broker*, *Specialist*, and *Wildcard* automatically re-skin their titles and starting gear to fit your active world. Or choose **Custom** to roll stats (`35%–75%`), 1-tap swap values, and pair any Primary Perk, Secondary Edge, and Starting Flaw.
* **Interactive 4-Slot Mad-Lib Backstory:** Pick your *Origin*, *Catalyst*, *Ambition*, and *Burden* to inject real Turn 1 stats, gear, debts, or active grudges linked to the pre-simulated cast.
* **Organic Scale Tiers (`STREET` → `CREW` → `EMPIRE`):** Earn power through world state—recruiting allies or claiming safehouses unlocks off-screen **Crew Dispatches**; controlling territory or flipping faction leaders unlocks **Faction Decrees**.

### Tactile Play Board & Offline-First UX
* **Location Diorama & Interactive SVG Map:** Genre-tinted room stage with 3D-ringed NPC medallions (built from 6 combinatorial personality/tell/vulnerability layers + a collision-free dynamic name maker), legality-tagged floor loot, beveled exit portals, and a clickable territory graph.
* **Tabletop Feel:** Choose between **3D Virtual d100** dice or **Physical Dice** input, toggle **Devil's Bargains**, switch between **5 offline color palettes** (*Noir Slate, Phosphor Green, Amber CRT, Bone & Ink, Bloodline*), and enjoy procedural Web Audio SFX.
* **Local Persistence & Optional Offline AI:** 3 IndexedDB save slots with zero-reset mobile session resume, offline JSON vault import/export, and optional client-side WebGPU/WASM local AI narration.

---

## Architecture & Verification

```text
src/
├── sim/
│   ├── worldBlueprints.ts   # 7 core living-world cartridges + Custom World compiler
│   ├── historySim.ts        # Deterministic 50-tick Utility AI world generator
│   ├── clauseFirewall.ts    # Outcome stripper, negation guard & entity slot binder
│   ├── stimulusBrain.ts     # 10-class linear classifier + bounded IndexedDB learner
│   ├── brainWeights.json    # Zero-download base weights
│   ├── actionCompiler.ts    # Physics precondition type-checker & Pre-Roll contracts
│   ├── v3Campaign.ts        # Turn loop, economy conservation, Zoom Tiers & Legacy
│   ├── archetypes.ts        # 5 genre-fluid classes, Custom roller & Mad-Lib hooks
│   ├── itemRegistry.ts      # 45+ cross-era items with tag-driven affordance rules
│   ├── npcTemplates.ts      # 6-layer combinatorial NPC generator
│   ├── nameMaker.ts         # Era-tuned collision-free dynamic name & epithet maker
│   └── stressTester.ts      # 35-case adversarial gauntlet + 150-turn invariant fuzzer
└── components/
    ├── V3PlayView.tsx            # Tactile Play Board, Turn Feed, Intel & Ops console
    ├── WorldTrackerWidgets.tsx   # 9 bespoke 3D-shaded SVG tracker widgets
    ├── InteractiveNodeMap.tsx    # Clickable SVG territory map & inspect drawer
    ├── CampaignForgeModal.tsx    # 3-step World, Archetype & Identity Forge
    ├── CustomWorldBuilderModal.tsx # 3-step Blueprint Modder & .grimoire.json exporter
    ├── SettingsAndVaultPanel.tsx # Player-focused palettes, dice, SFX, AI & save vault
    └── DevBrainModal.tsx         # Hidden diagnostics, Stress Fuzzer, Sim Lab & brain export
```

### Automated QA Baseline
The simulation core ships with a built-in synchronous QA harness (`src/sim/stressTester.ts`) verifying:
* **35/35 Adversarial Gauntlet:** Blocks OOD emotes/nonsense, hard-negative English idioms (*"kill time"*, *"shoot a glance"*), godmoding tails, reflexive self-harm, empty-room combat, unarmed/empty-bluff exploits, and token injection.
* **150/150 Stateful Fuzz Turns (0 Violations):** Enforces credit conservation, Vitality bounds, zero phantom combat, non-contradictory deltas, no free sabotage ownership, dead/captive actor locks, clock bounds, and permadeath legacy handoffs across random seeds.

---

## Local Development

```bash
# Clone the repository
git clone [https://github.com/JTrenholm/solo_rpg.git](https://github.com/JTrenholm/solo_rpg.git)
cd solo_rpg

# Install dependencies
npm install

# Run local dev server
npm run dev

# Production build & type-check
npm run build
```

### Developer Diagnostics
All internal testing tools are hidden from normal gameplay and Settings. To open the **Developer Console** (Brain Diagnostics, 35+150 Stress Tester, Simulation Core Lab, Brain Trace toggle, and anonymized `pg-brain-pack.json` export):
* Tap the **`V4`** badge on the Title Screen **7 times**, or
* Type `/dev` (or `/dev_brain`) into the action bar during play.

---

## License

MIT
