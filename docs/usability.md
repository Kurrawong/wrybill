# Usability round

How wrybill is tested with people before and after a release, and the scripted version of the same tasks in `test/usability`. The method follows the Skosmos team's (Suominen et al. 2015): five participants, scenario tasks rather than micro tasks, think-aloud, one round before the release and one after. The literature review that led to it is the "Wrybill information organisation and UX" review of October 2026.

## What is measured

| Measure | How |
| --- | --- |
| Task success | The participant reaches the concept, page or answer the task names, without help |
| Time | From reading the task aloud to the participant saying they are done |
| Surface switches | The order of surfaces passed through: Canvas, Browse, List, Search, Resource. A switch is a move from one to another |
| Where it broke | Where the participant backed out, re-read, or asked a question |

## Scenario tasks

Each task names the data to open from the Open page. The participant is told nothing about the interface.

1. **Indexing.** Open "Dairy products". You are indexing an abstract about milk with almost all of its fat removed. Find the term you would assign. (Expected: Search for "skimmed"; the hit shows the preferred label with "also: skimmed milk"; opening it lands on the Skim milk page.)
2. **Learning.** Open "Dairy products". Explain how the scheme divides milk. (Expected: Browse or the canvas shows two arrays under Milk, "milk by source animal" and "milk by fat content", as group frames rather than concepts.)
3. **Placing.** Open "Rock types". Where does Tuff sit, and is it anywhere else? (Expected: Search, then Browse; the path bar shows the canonical path through Clastic sedimentary rock; the details head shows a second path through Pyroclastic rock.)
4. **Recovering.** Open "Rock types". Find the entry for "obsidianite". (Expected: no hits; the empty state names the query and the scheme and offers a nearest label, a wider scope and Browse.)
5. **Overview.** Open "Rock types". Show only the igneous rocks and then return to the whole scheme. (Expected: double-click Igneous rock on the canvas, or its Focus button; the path bar above the canvas returns.)

## Running the scripted version

The scripted tasks in `test/usability/scenarios.spec.ts` follow the expected path of each task with Playwright. They check that every step the design relies on exists, record the time and the surfaces passed through, and write `test/usability/results/<date>.json`. They do not replace the sessions with people: a script cannot hesitate.

```bash
pnpm usability
```

The command starts the app on port 5185 and needs the Chromium build Playwright installs with `npx playwright install chromium`.

## Tree test for the interface words

The words in the top bar and the Open page are tested apart from the interface, with people outside the project, as a tree test: a participant sees only the words and is asked where they would go for a task. The words under test are Canvas, Browse, List, Resource, Document, Search, Views, Data and Open. Tasks:

| Task | Expected word |
| --- | --- |
| See every term in alphabetical order | List |
| See how the whole scheme is shaped | Canvas |
| Walk down from the top terms | Browse |
| Load a different vocabulary | Data |
| Read everything the source says about one term | Resource |
| Find a term when you only know a synonym | Search |
| Choose which properties the cards show | Views |

A word fails when fewer than four of five participants pick it first. The record of each round goes in `test/usability/results/` as `tree-test-<date>.md`.
