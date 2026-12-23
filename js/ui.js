// 介面小元件：對話框、提示、橫幅、面板
import { escapeHtml } from './util.js';

export const $ = (sel, root = document) => root.querySelector(sel);

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// ---------- 提示 ----------
let toastTimer = 0;
export function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------- 對話框 ----------
// buttons: [{ label, kind: 'primary' | 'danger' | '', value, onClick? }]
// onClick 回傳 false 時不關閉。
let modalResolve = null;
export function modal({ title, body, buttons = [{ label: '好', kind: 'primary', value: true }], dismissValue = null, id }) {
  const wrap = $('#modal');
  if (modalResolve) { modalResolve(dismissValue); modalResolve = null; }
  wrap.innerHTML = '';
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', id: id || null });
  box.append(h('h3', {}, title));
  const b = h('div', { class: 'body' });
  if (typeof body === 'string') b.innerHTML = body; else if (body) b.append(body);
  box.append(b);
  const acts = h('div', { class: 'acts' });
  const p = new Promise((res) => { modalResolve = res; });
  for (const btn of buttons) {
    const el = h('button', { type: 'button', class: 'btn ' + (btn.kind || ''), 'data-value': String(btn.value) }, btn.label);
    el.addEventListener('click', async () => {
      if (btn.onClick) {
        const r = await btn.onClick();
        if (r === false) return;
      }
      closeModal(btn.value);
    });
    acts.append(el);
  }
  box.append(acts);
  wrap.append(box);
  wrap.hidden = false;
  return p;
}

export function closeModal(value = null) {
  const wrap = $('#modal');
  wrap.hidden = true;
  wrap.innerHTML = '';
  if (modalResolve) { const r = modalResolve; modalResolve = null; r(value); }
}

export function isModalOpen() { return !$('#modal').hidden; }

// 名稱輸入對話框
export function askName({ title, label, initial = '', placeholder = '', validate }) {
  const input = h('input', { class: 'field', type: 'text', maxlength: '40', value: initial, placeholder, autocomplete: 'off', enterkeyhint: 'done', id: 'nameInput' });
  const err = h('div', { class: 'field-err', id: 'nameErr' });
  const body = h('div', {}, h('p', { class: 'muted small' }, label), input, err);
  let result = null;
  const submit = () => {
    const r = validate(input.value);
    if (!r.ok) { err.textContent = r.msg; input.focus(); return false; }
    result = r.name;
    return true;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (submit()) closeModal(true); }
  });
  const p = modal({
    title, body,
    buttons: [
      { label: '取消', value: false },
      { label: '確定', kind: 'primary', value: true, onClick: submit },
    ],
    dismissValue: false,
  }).then((ok) => (ok ? result : null));
  setTimeout(() => { input.focus(); input.select(); }, 60);
  return p;
}

// ---------- 橫幅 ----------
export function banner(key, { text, kind = 'info', actions = [] } = {}) {
  const box = $('#banners');
  let el = box.querySelector(`[data-key="${key}"]`);
  if (!text) { if (el) el.remove(); return; }
  if (!el) { el = h('div', { class: 'banner', 'data-key': key }); box.append(el); }
  el.className = 'banner ' + kind;
  el.innerHTML = '';
  el.append(h('span', { class: 'msg' }, text));
  if (actions.length) {
    const a = h('span', { class: 'acts' });
    for (const act of actions) a.append(h('button', { type: 'button', class: 'btn small ' + (act.kind || ''), onclick: act.onClick }, act.label));
    el.append(a);
  }
}

// ---------- 面板 ----------
export function openPanel(title, content) {
  $('#panelTitle').textContent = title;
  const body = $('#panelBody');
  body.innerHTML = '';
  body.append(content);
  $('#panel').hidden = false;
  body.scrollTop = 0;
  document.body.classList.add('panel-open');
}

export function closePanel() {
  $('#panel').hidden = true;
  document.body.classList.remove('panel-open');
  $('#panelBody').innerHTML = '';
}

export function kv(pairs) {
  const dl = h('dl', { class: 'kv' });
  for (const [k, v] of pairs) {
    dl.append(h('dt', {}, k));
    const dd = h('dd');
    if (v instanceof Node) dd.append(v); else dd.textContent = v;
    dl.append(dd);
  }
  return dl;
}

export { escapeHtml };
