// 介面圖示：全部自己畫的向量圖，啟動時放進頁面一次，之後用 icon('名稱') 取用
const G = {
  honey: ['0 0 40 40', '<path d="M20 3C27 13 33 19 33 26a13 13 0 0 1-26 0C7 19 13 13 20 3z" fill="#eaa935"/><path d="M12 25a8 8 0 0 0 5 8" stroke="#fff3cf" stroke-width="3" fill="none" stroke-linecap="round"/>'],
  water: ['0 0 40 40', '<path d="M20 3C27 13 33 19 33 26a13 13 0 0 1-26 0C7 19 13 13 20 3z" fill="#58b2e4"/><path d="M12 25a8 8 0 0 0 5 8" stroke="#e2f5ff" stroke-width="3" fill="none" stroke-linecap="round"/>'],
  worm: ['0 0 40 40', '<g fill="none" stroke-linecap="round"><path d="M6 28C10 14 18 32 24 20S33 11 34 11" stroke="#a65c24" stroke-width="10"/><path d="M6 28C10 14 18 32 24 20S33 11 34 11" stroke="#dc9250" stroke-width="7"/><path d="M11 19l3 5M18 23l3 4M23 16l4 3M29 10l2 4" stroke="#a65c24" stroke-width="1.6"/></g>'],
  coin: ['0 0 40 40', '<circle cx="20" cy="21" r="16" fill="#c98a1c"/><circle cx="20" cy="19" r="15.500" fill="#f4c04a"/><circle cx="20" cy="19" r="10.500" fill="none" stroke="#d79b2a" stroke-width="2"/>'],
  ant: ['0 0 48 40', '<g stroke="#2b1f12" stroke-width="2.200" fill="none" stroke-linecap="round"><path d="M25 20L20 7M26 20L28 6M28 20L36 9M25 21L20 34M26 21L28 35M28 21L36 32M39 17L45 11M39 23L45 29"/></g><g fill="#2b1f12"><ellipse cx="12" cy="20" rx="10.500" ry="7.600"/><ellipse cx="27" cy="20" rx="6.500" ry="4"/><ellipse cx="38" cy="20" rx="5.400" ry="5"/></g><ellipse cx="10" cy="17.500" rx="4.500" ry="2" fill="#a8854a"/>'],
  queen: ['0 0 56 40', '<g stroke="#2b1f12" stroke-width="2.400" fill="none" stroke-linecap="round"><path d="M31 20L26 6M33 20L36 5M35 20L44 8M31 21L26 35M33 21L36 36M35 21L44 33M47 17L54 10M47 23L54 30"/></g><g fill="#2b1f12"><ellipse cx="15" cy="20" rx="14" ry="9.500"/><ellipse cx="34" cy="20" rx="8" ry="5.400"/><ellipse cx="46" cy="20" rx="6" ry="5.600"/></g><ellipse cx="12" cy="16.500" rx="6" ry="2.600" fill="#b8925a"/><path d="M39 12l-1-9 4.500 4 3.500-6 3.500 6 4.500-4-1 9z" fill="#f4c04a" stroke="#c98a1c"/>'],
  egg: ['0 0 40 40', '<g fill="#fffdf6" stroke="#bfa974" stroke-width="1.600"><ellipse cx="14" cy="24" rx="8" ry="5" transform="rotate(-20 14 24)"/><ellipse cx="26" cy="16" rx="8" ry="5" transform="rotate(25 26 16)"/><ellipse cx="26" cy="28" rx="8" ry="5"/></g>'],
  larva: ['0 0 40 40', '<g fill="none" stroke-linecap="round"><path d="M11 28C5 17 15 8 25 11c7 2 9 9 5 14" stroke="#b89a5c" stroke-width="13"/><path d="M11 28C5 17 15 8 25 11c7 2 9 9 5 14" stroke="#fbf1d6" stroke-width="10.500"/><path d="M5 22l8-2M9 12l6 6M20 6v8M31 10l-5 6M37 20h-8" stroke="#dcc794" stroke-width="1.800"/></g><circle cx="30" cy="27" r="1.600" fill="#8a6430"/>'],
  pupa: ['0 0 40 40', '<ellipse cx="20" cy="20" rx="15" ry="9" transform="rotate(-25 20 20)" fill="#dcb880" stroke="#a37e45" stroke-width="1.800"/><path d="M11 23c5-6 12-9 19-10" stroke="#f3dcb2" stroke-width="2.400" fill="none" stroke-linecap="round"/><circle cx="31" cy="14" r="2.200" fill="#8a6430"/>'],
  home: ['0 0 40 40', '<path d="M10 19v14h20V19L20 10z" fill="#f4d9a0"/><rect x="17" y="23" width="7" height="10" rx="1" fill="#a65c24"/><path d="M5 20L20 6l15 14" fill="none" stroke="#a65c24" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>'],
  shop: ['0 0 40 40', '<path d="M8 17h24v16a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z" fill="#f4d9a0"/><path d="M5 8h30l2 9a4.600 4.600 0 0 1-8.500 0 4.600 4.600 0 0 1-8.500 0 4.600 4.600 0 0 1-8.500 0A4.600 4.600 0 0 1 3 17z" fill="#dd6f4a"/><path d="M15 8h5v9a4.300 4.300 0 0 1-8.500 0zM25 8h5l-1 9a4.300 4.300 0 0 1-4 3z" fill="#fff3dd"/><rect x="16" y="24" width="8" height="11" fill="#a65c24"/>'],
  gear: ['0 0 40 40', '<g fill="#8e8474"><circle cx="20" cy="20" r="11"/><rect x="17" y="4" width="6" height="32" rx="2"/><rect x="17" y="4" width="6" height="32" rx="2" transform="rotate(60 20 20)"/><rect x="17" y="4" width="6" height="32" rx="2" transform="rotate(120 20 20)"/></g><circle cx="20" cy="20" r="5" fill="#fffcf4"/>'],
  lock: ['0 0 40 40', '<path d="M12 19v-6a8 8 0 0 1 16 0v6" fill="none" stroke="#8e8474" stroke-width="4"/><rect x="8" y="18" width="24" height="17" rx="4" fill="#a89a80"/><circle cx="20" cy="26" r="3" fill="#fffcf4"/>'],
  hunt: ['0 0 40 40', '<circle cx="20" cy="20" r="15" fill="#dd6f4a"/><circle cx="20" cy="20" r="10.500" fill="#fff3dd"/><circle cx="20" cy="20" r="6" fill="#dd6f4a"/><circle cx="20" cy="20" r="2" fill="#fff3dd"/>'],
  view: ['0 0 40 40', '<path d="M7 15V7h8M33 15V7h-8M7 25v8h8M33 25v8h-8" fill="none" stroke="#7d6a4b" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>'],
  down: ['0 0 40 40', '<path d="M9 15l11 11 11-11" fill="none" stroke="#7d6a4b" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"/>'],
  menu: ['0 0 40 40', '<path d="M8 11h24M8 20h24M8 29h24" stroke="#7d6a4b" stroke-width="4.500" stroke-linecap="round"/>'],
  back: ['0 0 40 40', '<path d="M25 8L13 20l12 12" fill="none" stroke="#7d6a4b" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"/>'],
  pen: ['0 0 40 40', '<path d="M8 32l2-9L26 7l7 7-16 16z" fill="#eaa935" stroke="#a37014" stroke-width="2" stroke-linejoin="round"/><path d="M8 32l2-9 7 7z" fill="#46371f"/>'],
  pause: ['0 0 40 40', '<rect x="10" y="8" width="7" height="24" rx="2.500" fill="#7d6a4b"/><rect x="23" y="8" width="7" height="24" rx="2.500" fill="#7d6a4b"/>'],
  play: ['0 0 40 40', '<path d="M12 7l20 13-20 13z" fill="#6da24e" stroke="#6da24e" stroke-width="3" stroke-linejoin="round"/>'],
  clamp: ['0 0 40 40', '<path d="M18 5c-6 9-8 19-3 30M22 5c6 9 8 19 3 30" fill="none" stroke="#8e98a0" stroke-width="4" stroke-linecap="round"/><path d="M17 6h6" stroke="#6b747b" stroke-width="5" stroke-linecap="round"/>'],
  dice: ['0 0 40 40', '<rect x="6" y="6" width="28" height="28" rx="7" fill="#fffdf4" stroke="#a37014" stroke-width="3"/><g fill="#a37014"><circle cx="14" cy="14" r="2.900"/><circle cx="26" cy="14" r="2.900"/><circle cx="20" cy="20" r="2.900"/><circle cx="14" cy="26" r="2.900"/><circle cx="26" cy="26" r="2.900"/></g>'],
  broom: ['0 0 40 40', '<path d="M31 6L20 20" stroke="#a65c24" stroke-width="4.500" stroke-linecap="round"/><path d="M14 17l10 9-7 9-13-1c4-3 6-10 10-17z" fill="#eaa935" stroke="#a37014" stroke-width="2" stroke-linejoin="round"/><path d="M15 24l-5 9M20 27l-5 7" stroke="#a37014" stroke-width="1.800" stroke-linecap="round"/>'],
  cross: ['0 0 40 40', '<path d="M11 11l18 18M29 11L11 29" stroke="#c2512f" stroke-width="5" stroke-linecap="round"/>'],
  out: ['0 0 40 40', '<path d="M8 24v8a2 2 0 0 0 2 2h20a2 2 0 0 0 2-2v-8" fill="none" stroke="#8e8474" stroke-width="4" stroke-linecap="round"/><path d="M20 26V7M12 14l8-8 8 8" fill="none" stroke="#6da24e" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"/>'],
  box: ['0 0 40 40', '<path d="M5 13h30v20a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" fill="#dcb880"/><path d="M7 5h26l2 9H5z" fill="#c59a5c"/><path d="M15 20h10" stroke="#8a6430" stroke-width="3.500" stroke-linecap="round"/>'],
  sync: ['0 0 40 40', '<path d="M32 17A13 13 0 0 0 9 13M8 23a13 13 0 0 0 23 4" fill="none" stroke="#58b2e4" stroke-width="4.500" stroke-linecap="round"/><path d="M8 5v9h9M32 35v-9h-9" fill="none" stroke="#58b2e4" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"/>'],
  tag: ['0 0 40 40', '<path d="M6 8h13l16 16-12 12L6 20z" fill="#f4d9a0" stroke="#a65c24" stroke-width="2.500" stroke-linejoin="round"/><circle cx="13" cy="15" r="3" fill="#a65c24"/>'],
  moon: ['0 0 40 40', '<path d="M29 26A14 14 0 0 1 15 8a14 14 0 1 0 18 17 13 13 0 0 1-4 1z" fill="#7f8fd0"/><circle cx="29" cy="11" r="2" fill="#f4c04a"/><circle cx="35" cy="17" r="1.500" fill="#f4c04a"/>'],
  tool: ['0 0 40 40', '<path d="M7 33l13-13" stroke="#a65c24" stroke-width="6" stroke-linecap="round"/><path d="M33 12l-5 5-5-5 5-5a9 9 0 0 0-11 11 9 9 0 0 0 11 5 9 9 0 0 0 5-11z" fill="#8e98a0"/>'],
  warn: ['0 0 40 40', '<path d="M20 5l16 28H4z" fill="#f0b43c" stroke="#f0b43c" stroke-width="4" stroke-linejoin="round"/><path d="M20 15v9" stroke="#5a3a06" stroke-width="4" stroke-linecap="round"/><circle cx="20" cy="30" r="2.300" fill="#5a3a06"/>'],
  leaf: ['0 0 40 40', '<path d="M6 33C5 15 17 5 35 6c1 18-9 29-25 27z" fill="#7fa94a" stroke="#4f7430" stroke-width="2" stroke-linejoin="round"/><path d="M5 35L27 14M13 27l1-9M13 27l9 0M19 21l1-8M19 21l8 0" fill="none" stroke="#e6efb8" stroke-width="2" stroke-linecap="round"/>'],
  book: ['0 0 40 40', '<path d="M8 5h22a3 3 0 0 1 3 3v24a3 3 0 0 1-3 3H8z" fill="#a65c24"/><path d="M11 8h18a1.500 1.500 0 0 1 1.500 1.500v20A1.500 1.500 0 0 1 29 31H11z" fill="#fffaec"/><path d="M8 5v30" stroke="#7a4a26" stroke-width="4"/><path d="M15 25c5-1 7-4 11-11" fill="none" stroke="#6da24e" stroke-width="2.600" stroke-linecap="round"/><circle cx="26" cy="14" r="2.400" fill="#eaa935"/>'],
  move: ['0 0 40 40', '<path d="M20 5v30M5 20h30M15 10l5-5 5 5M15 30l5 5 5-5M10 15l-5 5 5 5M30 15l5 5-5 5" fill="none" stroke="#7d6a4b" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round"/>'],
};
const NS = 'http://www.w3.org/2000/svg';

export function installIcons() {
  const box = document.createElement('div'); box.id = 'icons'; box.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  box.innerHTML = `<svg xmlns="${NS}">${Object.entries(G).map(([k, [v, d]]) => `<symbol id="i-${k}" viewBox="${v}">${d}</symbol>`).join('')}</svg>`;
  document.body.prepend(box);
}

// size：高度（px），寬度依圖示比例
export function icon(name, size = 20) {
  const [, , w, hgt] = G[name][0].split(' ').map(Number);
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('class', 'i'); s.setAttribute('width', Math.round(size * w / hgt)); s.setAttribute('height', size); s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#i-' + name); s.append(u);
  return s;
}
export function setIcon(el, name, size) { el.textContent = ''; el.append(icon(name, size)); }
