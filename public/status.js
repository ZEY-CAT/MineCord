'use strict';

const summary = document.querySelector('#status-summary');
const services = document.querySelector('#services');
const button = document.querySelector('#refresh');
const states = new Set(['operational', 'degraded', 'unavailable', 'unknown']);

async function refresh() {
  button.disabled = true;
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (!response.ok) throw new Error('Status endpoint unavailable');
    const result = await response.json();
    services.replaceChildren(...result.services.map(service => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      const state = document.createElement('span');
      const detail = document.createElement('p');
      name.textContent = service.name;
      state.textContent = states.has(service.status) ? service.status : 'unknown';
      state.className = state.textContent;
      detail.textContent = service.detail;
      item.append(name, state, detail);
      return item;
    }));
    summary.textContent = 'Checked ' + new Date(result.checkedAt).toLocaleTimeString();
  } catch {
    services.replaceChildren();
    summary.textContent = 'Status could not be checked. Current service availability is unknown.';
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', refresh);
refresh();
