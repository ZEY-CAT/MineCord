(() => {
  'use strict';

  function conversationScope() {
    if (currentGroupDm) return 'gdm:' + currentGroupDm.id;
    if (currentDM && me?.username) return 'dm:' + [me.username, currentDM].sort().join('::');
    if (currentChannel?.type === 'text' && currentServer) return scope();
    return '';
  }

  function setText(node, value, edited) {
    node.querySelector('.minecordMessageText').textContent = value;
    node.querySelector('.msgEdited').hidden = !edited;
  }

  const baseCreateMessageRow = createMessageRow;
  createMessageRow = function (message) {
    const node = baseCreateMessageRow(message);
    if (!message.id) return node;
    const bubble = node?.querySelector('.bubble');
    if (!bubble) return node;
    node.dataset.messageId = message.id;
    const text = document.createElement('span');
    text.className = 'minecordMessageText';
    for (const child of [...bubble.childNodes]) {
      if (child.nodeType === 3) child.remove();
    }
    bubble.prepend(text);
    const mark = document.createElement('span');
    mark.className = 'msgEdited';
    mark.textContent = '(edited)';
    text.after(mark);
    setText(node, message.text || '', message.editedAt);
    const conversation = conversationScope();
    if (message.from !== me?.username || !conversation) return node;
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'msgEdit icon';
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', 'Edit your message');
    edit.addEventListener('click', async () => {
      const previous = text.textContent;
      const value = await showPrompt('Change what you sent. Other people in this conversation will see the edit.', 'Edit message', {
        label: 'Message', value: previous, required: true, confirmText: 'Save edit'
      });
      if (value === null || value === previous) return;
      if (value.length > 2000) return showAlert('Keep messages to 2,000 characters or less.', 'Edit message');
      if (ws?.readyState !== 1) return showAlert('You’re offline. Reconnect before editing the message.', 'Edit message');
      send({ type: 'edit_message', scope: conversation, messageId: message.id, text: value });
    });
    bubble.append(edit);
    return node;
  };

  const baseHandle = handle;
  handle = function (message) {
    baseHandle(message);
    if (message.type !== 'message_edited') return;
    for (const [previews, render] of [[dmLastMessages, renderDMs], [groupLastMessages, renderGroupDms]]) {
      for (const item of Object.values(previews)) {
        if (item?.id !== message.messageId) continue;
        item.text = message.text;
        item.editedAt = message.editedAt;
        render();
        break;
      }
    }
    if (message.scope !== conversationScope()) return;
    const row = [...$('messages').children].find(item => item.dataset.messageId === message.messageId);
    if (row?.querySelector('.minecordMessageText')) setText(row, message.text, true);
  };
})();
