'use strict';

(function (root) {
  function createComposer({ input, status, button, target, send, clock = root, timeoutMs = 8000 }) {
    let pending = null;
    let sequence = 0;
    let selectedKey;
    const drafts = new Map();
    const sendLabel = button?.textContent || 'Send';
    function showPending() {
      if (!button) return;
      // Don't blur the submitter or the message input. submit() already rejects repeats.
      button.setAttribute('aria-disabled', String(Boolean(pending)));
      button.textContent = pending ? 'Sending…' : sendLabel;
    }
    function remember(key, draft, notice) {
      if (key === null) return;
      if (draft || notice) drafts.set(key, {draft, notice});
      else drafts.delete(key);
    }
    function syncTarget() {
      const nextKey = target()?.key ?? null;
      if (selectedKey === undefined) { selectedKey = nextKey; return; }
      if (nextKey === selectedKey) return;
      remember(selectedKey, input.value, status.textContent);
      selectedKey = nextKey;
      const saved = drafts.get(nextKey);
      input.value = saved?.draft || '';
      status.textContent = saved?.notice || '';
    }
    const uncertain = 'Delivery not confirmed. Check the conversation before sending again.';
    function finish(message) {
      if (!pending) return;
      const expected = pending;
      clock.clearTimeout(expected.timer);
      syncTarget();
      pending = null;
      showPending();
      const notice = message?.ok === true ? '' : message?.error || uncertain;
      let draft = selectedKey === expected.key ? input.value : drafts.get(expected.key)?.draft || '';
      if (message?.ok === true && draft === expected.draft) draft = '';
      remember(expected.key, draft, notice);
      if (selectedKey === expected.key) {
        input.value = draft;
        status.textContent = notice;
      }
    }
    return {
      submit(event) {
        event.preventDefault();
        syncTarget();
        if (pending) {
          if (pending.key !== selectedKey) status.textContent = 'Wait for the previous message to finish before sending again.';
          return;
        }
        const destination = target();
        const draft = input.value;
        const text = draft.trim();
        if (!destination || !text) return;
        if (text.length > 2000) {
          status.textContent = 'Keep messages to 2,000 characters or less.';
          return;
        }
        const clientMessageId = String(++sequence);
        try {
          if (!send({...destination.packet, text, clientMessageId})) {
            status.textContent = 'Message not sent. Wait for MineCord to reconnect, then press Send again.';
            return;
          }
        } catch {
          status.textContent = uncertain;
          return;
        }
        status.textContent = 'Sending…';
        pending = { draft, key: destination.key, id: clientMessageId, timer: clock.setTimeout(() => finish(), timeoutMs) };
        showPending();
      },
      result(packet) {
        if (packet?.type === 'message_send_result' && packet.clientMessageId === pending?.id) finish(packet);
      },
      disconnected() { finish(); },
      syncTarget
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {createComposer};
  else root.createMineCordChatComposer = createComposer;
})(globalThis);
