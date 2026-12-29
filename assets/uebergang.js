// SPDX-License-Identifier: AGPL-3.0-or-later
// Page changes use a CSS view transition (@view-transition { navigation: auto }). If a navigation aborts the transition
// (back, forward, reload, fast second click), the browser rejects an internal promise with AbortError "Transition was skipped".
// The page cannot reach that promise, and it is not an error. Only exactly this rejection is marked as handled;
// every other error (including a different AbortError) stays an unhandled rejection and still shows in the console.
window.addEventListener('unhandledrejection', function (e) {
  const grund = e.reason;
  if (grund && grund.name === 'AbortError' && /transition was skipped/i.test(grund.message || '')) e.preventDefault();
});
