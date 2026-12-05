'use strict';

(function (root) {
  function createComposer({ input, status, target, send, clock = root, timeoutMs = 8000 }) {
    let pending = null;
    let sequence = 0;
    const uncertain = 'Delivery not confirmed. Check the conversation before sending again.';
    function finish(message) {
      if (!pending) return;
      const expected = pending;
      clock.clearTimeout(expected.timer);
      pending = null;
      if (message?.ok === true && input.value === expected.draft && target()?.key === expected.key) input.value = '';
      status.textContent = message?.ok === true ? '' : message?.error || uncertain;
    }
    return {
      submit(event) {
        event.preventDefault();
        if (pending) return;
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
      },
      result(packet) {
        if (packet?.type === 'message_send_result' && packet.clientMessageId === pending?.id) finish(packet);
      },
      disconnected() { finish(); }
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {createComposer};
  else root.createMineCordChatComposer = createComposer;
})(globalThis);
