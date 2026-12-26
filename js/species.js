// 各種螞蟻的資料：名字、體型、住什麼巢、吃什麼。同一套規則照這裡的差別運作。
// 內部的 sugar 是「主要的食物」：黑棘蟻是糖水，切葉蟻是葉子（搬回巢變成蘑菇田的養分）。
export const DIVES = 'polyrhachis-dives'; export const ATTA = 'atta-cephalotes';
export const SPECIES_OF = {
  [DIVES]: {
    id: DIVES, name: '黑棘蟻', sci: 'Polyrhachis dives', home: 'dives', nest: 'leaf', food: '糖水', foodDish: '糖水盤', unit: '滴', make: '縫', hunts: true,
    size: null,                                                  // 工蟻只有一種體型（LIFE.workerSize）
  },
  [ATTA]: {
    id: ATTA, name: '切葉蟻', sci: 'Atta cephalotes', home: 'atta', nest: 'soil', food: '葉子', foodDish: '枝條', unit: '片', make: '挖', hunts: false,
    // 遊戲裡的體長（mm）。實際是 2～14，蟻后約 22；太大的走不過通道，所以縮小一點
    size: { minim: [2.9, 3.6], media: [5, 6.6], major: [8.8, 9.8] }, queen: 12.6,
    share: { minim: 0.42, major: 0.07 }, majorFrom: 40,          // 微型四成多；族群到 40 隻以後才有兵蟻
  },
};
export const speciesOf = (save) => SPECIES_OF[(save && save.colony && save.colony.species) || DIVES] || SPECIES_OF[DIVES];
export const isAtta = (save) => speciesOf(save).id === ATTA;

// 目前畫面上的是哪一種。由 useYard 跟著存檔切換，身體比例和畫法都看這個
let live = DIVES;
export const setSpecies = (id) => { live = SPECIES_OF[id] ? id : DIVES; }; export const liveSpecies = () => live; export const attaNow = () => live === ATTA;

// 切葉蟻的階級：依體長
export const casteOf = (ant) => (ant.caste === 'queen' ? 'queen' : ant.size >= 8 ? 'major' : ant.size < 4.2 ? 'minim' : 'media');
export const CASTE_NAME = { queen: '蟻后', major: '兵蟻', media: '中型工蟻', minim: '微型工蟻' };
// 誰出門剪葉子：中型的。沒有中型的時候大家都去
export const forager = (save, a) => !isAtta(save) || casteOf(a) === 'media';

// 身體比例（都是體長的倍數，腰是原點，頭在前）。sp：背上的刺
const S = (hw, hl, tw, gw, gl, leg, sp) => {
  const hx = 0.5 - hl * 0.5 - 0.055; const t1 = hx - hl * 0.42; const gx = -0.5 + gl / 2; const px = gx + gl / 2 + 0.012; const t0 = px + 0.085; const w = px + 0.03;      // w：腰在哪裡
  return { hw, hl, tw, gw, gl, leg, sp, hx: hx - w, t0: t0 - w, t1: t1 - w, thorax: { c: (t0 + t1) / 2 - w, rx: (t1 - t0) * 0.55, ry: tw / 2 }, head: { c: hx - w, rx: hl * 0.52, ry: hw / 2 }, mandible: hx + hl * 0.45 + 0.085 - w, gaster: { c: w - gx, rx: gl / 2, ry: gw / 2 } };
};
export const ATTA_SHAPE = { minim: S(0.25, 0.23, 0.14, 0.2, 0.27, 0.95, 0.5), media: S(0.32, 0.27, 0.155, 0.225, 0.27, 1.12, 1), major: S(0.42, 0.33, 0.17, 0.24, 0.26, 0.98, 1), queen: S(0.235, 0.19, 0.25, 0.33, 0.38, 0.8, 0.6) };
