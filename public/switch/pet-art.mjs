// MineCord original art. Only catalog constants enter generated SVG.
export const skins = {
    slime: { label: 'Moss Slime', color: '#7ad987', dark: '#378d57', light: '#b8f4a8', eyes: '#283a42' },
    fox: { label: 'Ember Fox', color: '#f39a52', dark: '#b95838', light: '#fff0cf', eyes: '#3e2c31' },
    bee: { label: 'Honey Bee', color: '#f4cf4e', dark: '#4c3c33', light: '#fff2a7', eyes: '#332e35' },
    axolotl: { label: 'Bubble Axolotl', color: '#ed9fbd', dark: '#b85f8b', light: '#ffe0ed', eyes: '#413342' },
    misty: { label: 'Misty Tabby', color: '#a48d7d', dark: '#634f49', light: '#f1d8c1', eyes: '#38543c' },
    cat: { label: 'Moonlight Cat', color: '#626e8f', dark: '#383e64', light: '#e3dcff', eyes: '#25273d' },
    dog: { label: 'Biscuit Dog', color: '#cd925e', dark: '#73442e', light: '#f5d4a8', eyes: '#3b2a24' },
    wolf: { label: 'Frost Wolf', color: '#93a4b5', dark: '#4f6074', light: '#f0f6ff', eyes: '#334255' },
    rabbit: { label: 'Clover Rabbit', color: '#efe4de', dark: '#a3818e', light: '#ffeef2', eyes: '#473747' }
  };
export function petSvg(skinName, resting, accessory, premium) {
    const skin = Object.hasOwn(skins, skinName) ? skins[skinName] : skins.slime;
    const feline = ['cat', 'misty'].includes(skinName);
    const canine = ['dog', 'wolf'].includes(skinName);
    const earMarkup = skinName === 'fox' || feline || skinName === 'wolf'
      ? `<path d="M8 14 9 3l8 8M24 11 31 3l1 12" fill="${skin.dark}"/><path d="m11 10 1-3 2 4m13-1 3-4v5" fill="${skin.light}"/>`
      : skinName === 'axolotl'
        ? `<path d="M7 16 2 10l2-4 5 6m20 4 5-6-2-4-6 6" fill="${skin.dark}"/><path d="m5 9 3 4m20 0 3-4" stroke="${skin.light}" stroke-width="2"/>`
        : skinName === 'rabbit'
          ? `<path d="M10 16V3h5v10h8V3h5v13" fill="${skin.color}" stroke="${skin.dark}" stroke-width="2"/><path d="M12 5v8m14-8v8" stroke="#e9aebc" stroke-width="2"/>`
          : '';
    const wings = skinName === 'bee'
      ? `<path d="M8 17 3 13l-2 5 7 4m19-5 5-4 2 5-7 4" fill="#dff5ff" opacity=".85"/>`
      : '';
    const bands = skinName === 'bee'
      ? `<path d="M9 22h19v4H8zM11 28h15v3H11z" fill="${skin.dark}"/>`
      : '';
    const eyes = resting
      ? `<path d="m11 22 2 2 2-2m8 0 2 2 2-2" fill="none" stroke="${skin.eyes}" stroke-width="1.5"/>`
      : `<rect x="11" y="20" width="4" height="5" fill="${skin.eyes}"/><rect x="23" y="20" width="4" height="5" fill="${skin.eyes}"/>`;
    const face = `${eyes}<rect x="17" y="28" width="4" height="2" fill="${skin.dark}"/><rect x="7" y="26" width="3" height="2" fill="${skin.light}"/><rect x="28" y="26" width="3" height="2" fill="${skin.light}"/>`;
    const body = skinName === 'slime'
      ? `<path d="M7 16h25v13l-3 5H10l-3-5z" fill="${skin.color}"/><path d="M10 30h3v3h14v-3h3v4H10z" fill="${skin.dark}"/><rect x="10" y="16" width="5" height="3" fill="${skin.light}" opacity=".8"/>`
      : `<rect x="7" y="15" width="25" height="17" rx="2" fill="${skin.color}"/><rect x="11" y="30" width="5" height="4" fill="${skin.dark}"/><rect x="24" y="30" width="5" height="4" fill="${skin.dark}"/>`;
    const extra = skinName === 'fox' ? `<path d="M27 29 34 32l-7 2" fill="${skin.light}"/>` : '';
    const details = skinName === 'misty'
      ? `<path data-pet-detail="tabby" d="M12 16h2v3h2v-2h2v2h2v-2h2v2h2v-3h2M8 21h4m-4 4h4m15-4h4m-4 4h4" fill="none" stroke="${skin.dark}" stroke-width="1.5"/>`
      : skinName === 'dog' ? `<path d="M5 16h6v9H5zm23 0h6v9h-6z" fill="${skin.dark}"/>`
      : skinName === 'wolf' ? `<path d="m12 27 3-3h8l4 3-3 5H15z" fill="${skin.light}"/>`
      : '';
    const whiskers = feline ? `<path d="M7 28h5m-5 2h5m15-2h5m-5 2h5" stroke="${skin.light}"/>` : '';
    const muzzle = canine ? `<rect x="16" y="25" width="7" height="3" fill="${skin.dark}"/>` : '';
    const acc = accessory === 'bandana' ? '<path data-pet-accessory="bandana" d="M9 30h22l-3 4-7 5-7-5z" fill="#ef725d"/>'
      : accessory === 'flower' ? '<path data-pet-accessory="flower" d="M28 11h3V8h3v3h3v3h-3v3h-3v-3h-3z" fill="#f696c7"/><rect x="31" y="11" width="3" height="3" fill="#ffd879"/>' : '';
    const shop = premium === 'pet-accessory-crown' ? '<path data-pet-accessory="crown" d="m11 7 5 3 4-6 4 6 5-3-2 8H13z" fill="#ffd65e" stroke="#b47835"/>'
      : premium === 'pet-accessory-bow' ? '<path data-pet-accessory="bow" d="m7 9 7 3 6-3v7l-6-3-7 3z" fill="#f38dbd" stroke="#9c4373"/>' : '';
    return `<svg viewBox="0 0 40 40" role="img" aria-label="${skin.label}" xmlns="http://www.w3.org/2000/svg">${wings}${earMarkup}${body}${bands}${extra}${details}${face}${whiskers}${muzzle}${acc}${shop}</svg>`;
  }
