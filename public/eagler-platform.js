/* Eaglercraft controls are desktop-only. Activity received from friends is separate. */
(function (root) {
  'use strict';

  function supportsControls(nav) {
    if (!nav || typeof nav.userAgent !== 'string') return false;
    const ua = nav.userAgent;
    const platform = nav.userAgentData?.platform || nav.platform || '';
    const signals = ua + ' ' + platform;
    if (nav.userAgentData?.mobile === true ||
        /Android|iPhone|iPad|iPod|\biOS\b|\bMobile\b|Xbox|PlayStation|Nintendo|\bSwitch\b|\bCrOS\b|SMART-TV|SmartTV|\bTizen\b|Web0S|AFT[A-Z0-9]+/i.test(signals)) return false;

    // iPadOS can identify as an Intel Mac in desktop browsing mode.
    if (/Macintosh|MacIntel|\bmacOS\b/i.test(signals) && Number(nav.maxTouchPoints) > 1) return false;
    // Android desktop mode may present Linux. If touch makes this ambiguous,
    // default to presence-only rather than enabling pairing on an Android tablet.
    if (/\bLinux\b/i.test(signals) && Number(nav.maxTouchPoints) > 1) return false;
    return /\bWindows NT\b|\bMacintosh\b|\bX11;\s*Linux\b|\bLinux (?:x86_64|i686|aarch64)\b/i.test(ua) ||
      /^(?:Windows|Win32|Win64|macOS|MacIntel|Linux(?: (?:x86_64|i686|aarch64))?)$/i.test(platform);
  }

  if (typeof module === 'object' && module.exports) module.exports = { supportsControls };
  if (!root || !root.document) return;
  const allowsControls = supportsControls(root.navigator);
  Object.defineProperty(root, 'MineCordEaglerPlatform', {
    value: Object.freeze({ allowsControls }),
  });
  if (allowsControls) {
    for (const element of root.document.querySelectorAll('[data-eagler-desktop-controls]')) {
      element.hidden = false;
    }
  }
})(typeof window === 'object' ? window : null);
