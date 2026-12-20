# AI Chat Manager — MVP stabilization patch

This is a cumulative replacement-file patch, not a new extension or a new feature release.
Base: GitHub `syuan2000/ai-chat-manager-main`, branch `chat`, plus the previously delivered conversation synchronization fix. The branch did not yet contain that fix or the later local jump experiments. This patch includes the earlier sync replacements unchanged (except main.ts) so they are not lost.

## Install

Copy the eight files under src/ into the same paths in your checkout. If you made additional local edits, review your diff before replacing. No manifest, permissions, dependencies, CSS, storage schema, or new UI features are added.

- src/nav/jump.ts — bounded, cancellable seeking; one rendered-unit scan per seeking iteration; no repeated mutation-observer scans. Uses the existing direct-target path, progressive top seeking with fallback, adaptive steps, and a 150 ms render-check interval. Default budget is 30 s; a distance over 30 prompts must show measured index progress before it can use the 90 s safety ceiling. Stall protection remains 6.5 s. Genuine failures are reported, not hidden.
- src/nav/active.ts — pause position calculation during a jump; recompute when it ends (success, cancellation, or failure); remove per-scroll debug spam.
- src/main.ts — skip redundant update scheduling while jumping in the same conversation, but process route changes and resume after the jump. Preserves previous sync observer text/key changes.
- src/health-check.ts — check only once indexing is ready, verified prompts exist, and no automated jump is running; still warn on sustained missing messages after two checks.
- src/platform/chatgpt.ts, src/data/prompts.ts, src/ui/panel.ts, src/ui/bar.ts — unchanged from the previous sync ZIP: backend-only index, conversation ownership, bounded verification attempts, accurate sync status, and existing outline/rail.

Run `npm run build` in your project (install dependencies first if necessary). Reload the unpacked extension at chrome://extensions, then **reload the ChatGPT page itself**. Reloading only the extension can leave an invalidated content script in an existing tab. That browser lifecycle error cannot be repaired by a jump change.

## Automated checks (optional)

Use Node 24 and run from your project root:
- node tests/sync-regression.mjs
- node tests/navigation-regression.mjs

The tests execute the actual TypeScript source after stripping types with Node, against mocked DOM, timers, and backend responses. They cover prior-conversation isolation, fresh manual refresh, bounded unknown retry, new prompts, edits/branch replacement, API failures, out-of-order chat responses, paused/resumed tracking, health checks, cold and warm jumps, cold middle navigation, replies, stalls, cancellation, superseded clicks, and chat switching while seeking.

The cold simulation deliberately takes over 30 seconds while continuously making progress. The test verifies completion before the extended hard cap; simulated timing is NOT a real-world performance measurement. A stalled simulation must stop before 10 seconds; a warm direct simulation must finish within one second.

## Live MVP acceptance checklist

1. Build: npm run build succeeds; no unexpected console errors after a ChatGPT tab reload.
2. Open 3-, 35-, and 130-prompt chats: verified count and active position are correct; responsive rail, hover preview, outline and highlights still work.
3. Switch A -> B -> A rapidly: no foreign prompts or wrong highlights. Distinguish ChatGPT's own requests from extension requests via Initiator; fresh cached data should normally not refetch.
4. Add a prompt and edit an early prompt: index eventually matches backend-confirmed active branch; one unchanged manual refresh does not produce false stale warnings.
5. Jump to nearby prompt, distant middle prompt, first and last prompt, and highlighted reply. The correct destination must be reached (not merely a success log). Compare cold and warm separately. Reload tab before a cold test and do not visit older history first.
6. Press Esc during a jump, click a different destination mid-jump, and switch conversations: old jump must stop and position tracking resume.
7. Save and remove highlights, reload the page, switch chats: marks remain scoped and persistent.
8. Leave chat idle: no continuous extension fetches; no active-index or instance log spam. Test with DevTools closed as well.
9. Disconnect network briefly: keep previous verified list, recover via bounded retry or existing manual refresh.

## Remaining limitations

No full TypeScript/Vite build or live Chrome run was available in this workspace. The undocumented ChatGPT DOM/backend may change. A cold long-distance jump can still be slow or fail if ChatGPT never renders the target. A 90-second ceiling is not a speed target. No additional preloading, React-internal hooks, speculative network request, or background polling is introduced. An ambiguous uncached DOM ID can still cause bounded verification requests; it does not get appended to the index. Branch changes with no detectable new ID or text can still require manual refresh. This release candidate should only be distributed after the live acceptance checks pass; do not treat mocked results as a guarantee of zero bugs.
