const NITRO_ITEM_ID = 'minecord-nitro';
const NITRO_PRICE = 10_000;
const NITRO_REBATE = 5_000;

const CATALOG = Object.freeze([
  Object.freeze({ id: NITRO_ITEM_ID, category: 'Memberships', name: 'MineCord Nitro', description: 'Permanent Nitro name tag, Nitro server access, and the ability to ping Zayn. Get 5,000 MineCreds back once after purchase.', price: NITRO_PRICE, rebate: NITRO_REBATE, preview: 'linear-gradient(135deg,#8c35ab,#4c2db2)', slot: null }),
  { id: 'demo-decoration-aurora', category: 'Profile Decorations', name: 'Aurora Frame', description: 'A shimmering demo frame for your profile portrait.', price: 180, preview: 'linear-gradient(135deg,#4dd0e1,#5865f2,#d06bff)', slot: 'decoration' },
  { id: 'demo-decoration-ember', category: 'Profile Decorations', name: 'Ember Frame', description: 'A warm, ember-colored frame for your profile portrait and chat avatar.', price: 160, preview: 'linear-gradient(135deg,#ff9a52,#d83c63,#6e3dcc)', slot: 'decoration' },
  { id: 'demo-nameplate-neon', category: 'Nameplates', name: 'Neon Nameplate', description: 'A bright cyan accent behind your display name.', price: 120, preview: 'linear-gradient(90deg,#122f45,#14c9d6)', slot: 'nameplate' },
  { id: 'demo-nameplate-royal', category: 'Nameplates', name: 'Royal Nameplate', description: 'A deep purple nameplate accent.', price: 140, preview: 'linear-gradient(90deg,#30204f,#a377ff)', slot: 'nameplate' },
  { id: 'demo-theme-midnight', category: 'Themes', name: 'Midnight Theme', description: 'A darker accent palette for your client profile.', price: 250, preview: 'linear-gradient(135deg,#101522,#364b75)', slot: 'theme' },
  { id: 'demo-theme-forest', category: 'Themes', name: 'Forest Theme', description: 'A calm green accent palette for your client profile.', price: 250, preview: 'linear-gradient(135deg,#12291f,#3b8059)', slot: 'theme' },
  { id: 'demo-badge-builder', category: 'Badges', name: 'Builder Badge', description: 'A profile flair badge. This does not grant permissions.', price: 90, preview: 'linear-gradient(135deg,#687386,#aeb6c4)', slot: 'badge' },
  { id: 'demo-badge-stargazer', category: 'Badges', name: 'Stargazer Badge', description: 'A starfield-inspired profile flair badge.', price: 110, preview: 'linear-gradient(135deg,#171b43,#a174fa)', slot: 'badge' },
  { id: 'pet-accessory-crown', category: 'Pet Accessories', name: 'Tiny Gold Crown', description: 'Equip a little gold crown for your MineCord pet.', price: 180, preview: 'linear-gradient(135deg,#fff1a4,#d49a32)', slot: 'pet-accessory' },
  { id: 'pet-accessory-bow', category: 'Pet Accessories', name: 'Starlight Bow', description: 'Equip a lavender bow for your MineCord pet.', price: 140, preview: 'linear-gradient(135deg,#f1d1ff,#9f61de)', slot: 'pet-accessory' },
  { id: 'demo-title-president', category: 'Titles', name: 'PRESIDENT', description: 'A cosmetic title for your inventory.', price: 200, preview: 'linear-gradient(135deg,#143e64,#97752c)', slot: 'title' },
  { id: 'demo-title-dictator', category: 'Titles', name: 'DICTATOR', description: 'A cosmetic title for your inventory.', price: 200, preview: 'linear-gradient(135deg,#412238,#973f42)', slot: 'title' }
]);
const CATALOG_BY_ID = new Map(CATALOG.map(item => [item.id, item]));
const DEMO_CURRENCY = Object.freeze({ id: 'demo_credits', name: 'MineCreds', label: 'TEST CURRENCY · NO REAL-WORLD VALUE' });
const INITIAL_DEMO_CREDITS = 1000;

function initializeShop(data) {
  data.shop ||= { balances: {}, inventory: {}, transactions: [], idempotency: {}, demoGrants: {} };
  for (const key of ['balances', 'inventory', 'idempotency', 'demoGrants']) data.shop[key] ||= {};
  data.shop.transactions ||= [];
}

function equippedTitle(data, userId) {
  for (const entry of data.shop?.inventory?.[userId] || []) {
    const item = CATALOG_BY_ID.get(entry.itemId);
    if (entry.equipped && item?.slot === 'title') return item.name;
  }
  return null;
}

function hasNitro(data, userId) {
  return typeof userId === 'string' && Object.hasOwn(data.shop?.inventory || {}, userId) &&
    data.shop.inventory[userId].some(entry => entry.itemId === NITRO_ITEM_ID);
}

// An explicit maintainer grant persists on the exact account without a price or rebate.
function grantNitroToConfiguredOwner(data, owner, approvedUsername, createId) {
  if (!owner?.id || !approvedUsername || owner.username.toLowerCase() !== approvedUsername.toLowerCase()) return false;
  initializeShop(data);
  if (hasNitro(data, owner.id)) return false;
  const now = Date.now();
  (data.shop.inventory[owner.id] ||= []).push({ itemId: NITRO_ITEM_ID, equipped: false, ownedAt: now });
  data.shop.transactions.push({ id: createId('txn'), userId: owner.id, itemId: NITRO_ITEM_ID,
    amount: 0, kind: 'owner_nitro_grant', idempotencyKey: null, createdAt: now });
  return true;
}

function equippedCosmetics(data, userId) {
  const result = hasNitro(data, userId) ? { nitro: true } : {};
  for (const entry of data.shop?.inventory?.[userId] || []) {
    const item = CATALOG_BY_ID.get(entry.itemId);
    if (entry.equipped && ['decoration', 'nameplate', 'badge'].includes(item?.slot)) result[item.slot] = item.id;
  }
  return result;
}

function companionCosmetics(data, userId) {
  const inventories = data.shop?.inventory;
  const entries = inventories && Object.hasOwn(inventories, userId) && Array.isArray(inventories[userId]) ? inventories[userId] : [];
  const accessories = entries.filter(entry => CATALOG_BY_ID.get(entry?.itemId)?.slot === 'pet-accessory');
  return {
    accessory: accessories.find(entry => entry.equipped === true)?.itemId || null,
    ownedAccessories: [...new Set(accessories.map(entry => entry.itemId))]
  };
}

function shopRoutes(app, { data, save, requireAuth, originAllowed, createId, canUseShop, hasUnlimitedCredits = () => false, canOfferNitro = () => true, canClaimFreeNitro = () => false, onCosmeticsChanged, onTitleChanged }) {
  initializeShop(data);

  function grantDemoCredits(user) {
    const shop = data.shop;
    if (shop.demoGrants[user.id]) return;
    shop.balances[user.id] ||= 0;
    shop.balances[user.id] += INITIAL_DEMO_CREDITS;
    shop.demoGrants[user.id] = true;
    shop.transactions.push({
      id: createId('txn'),
      userId: user.id,
      itemId: DEMO_CURRENCY.id,
      amount: INITIAL_DEMO_CREDITS,
      kind: 'demo_grant',
      idempotencyKey: null,
      createdAt: Date.now()
    });
  }

  function inventoryFor(userId) {
    return (data.shop.inventory[userId] || []).map(entry => ({ ...entry, item: CATALOG_BY_ID.get(entry.itemId) || null }));
  }

  function persistShop(res, before) {
    try {
      save();
      return true;
    } catch (error) {
      data.shop = before;
      console.error('Shop transaction failed to persist:', error);
      res.status(500).json({ error: 'The shop operation could not be saved. No purchase was completed.' });
      return false;
    }
  }

  app.get('/api/shop', requireAuth, (req, res) => {
    const userId = req.minecordUser.id;
    const canPurchase = canUseShop(req.minecordUser);
    if (canPurchase && !data.shop.demoGrants[userId]) {
      const before = structuredClone(data.shop);
      grantDemoCredits(req.minecordUser);
      if (!persistShop(res, before)) return;
    }
    const freeClaim = canPurchase && !hasNitro(data, userId) && canClaimFreeNitro(req.minecordUser);
    const paidNitro = canOfferNitro();
    res.set('Cache-Control', 'no-store').json({
      currency: DEMO_CURRENCY,
      purchaseQuoteVersion: 1,
      balance: data.shop.balances[userId] || 0,
      unlimitedCredits: hasUnlimitedCredits(req.minecordUser),
      canPurchase,
      catalog: CATALOG.flatMap(item => item.id !== NITRO_ITEM_ID ? [item] : freeClaim
        ? [{ ...item, freeClaim: true, price: 0, rebate: 0, description: 'Your account can claim a permanent Nitro name tag and Nitro server access for free.' }]
        : paidNitro || hasNitro(data, userId) ? [item] : []),
      inventory: inventoryFor(userId),
      transactions: data.shop.transactions.filter(entry => entry.userId === userId).slice(-100).reverse()
    });
  });

  app.post('/api/shop/purchase', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    if (!canUseShop(req.minecordUser)) return res.status(403).json({ error: 'Complete onboarding before buying or equipping cosmetics.' });
    const item = CATALOG_BY_ID.get(req.body?.itemId);
    const key = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : '';
    const quote = req.body?.quote;
    if (!item) return res.status(400).json({ error: 'That catalog item is not available.' });
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(key)) return res.status(400).json({ error: 'A valid purchase confirmation key is required.' });
    if (quote !== undefined && (!quote || Array.isArray(quote) || typeof quote !== 'object' ||
        Object.keys(quote).length !== 2 || !Number.isSafeInteger(quote.price) || quote.price < 0 ||
        !Number.isSafeInteger(quote.rebate) || quote.rebate < 0)) {
      return res.status(400).json({ error: 'A valid MineCreds price and rebate are required.' });
    }
    const quoteMatches = (price, rebate) => quote === undefined || (quote.price === price && quote.rebate === rebate);
    const changedQuote = () => res.status(409).json({
      code: 'shop_quote_changed',
      error: 'This offer changed. Refresh the shop and review the price before confirming again.'
    });

    const userId = req.minecordUser.id;
    const nitro = item.id === NITRO_ITEM_ID;
    const freeClaim = req.body?.freeClaim === true;
    if (freeClaim && !nitro) return res.status(400).json({ error: 'Only Nitro can be claimed for free.' });
    const idempotencyKey = `${userId}:${key}`;
    const priorId = data.shop.idempotency[idempotencyKey];
    if (priorId) {
      const prior = data.shop.transactions.find(entry => entry.id === priorId);
      if (!prior) return res.status(409).json({ error: 'The purchase key has already been used.' });
      if (prior.itemId !== item.id || freeClaim !== (prior.kind === 'nitro_free_claim')) return res.status(409).json({ error: 'This purchase key was already used for a different offer.' });
      const rebate = nitro ? data.shop.transactions.find(entry => entry.kind === 'nitro_rebate' && entry.purchaseId === prior.id) : undefined;
      if (!quoteMatches(-prior.amount, rebate?.amount ?? 0)) return changedQuote();
      return res.json({ transaction: prior, rebate, balance: data.shop.balances[userId] || 0, inventory: inventoryFor(userId), unlimitedCredits: hasUnlimitedCredits(req.minecordUser), replayed: true });
    }
    if (freeClaim && !canClaimFreeNitro(req.minecordUser)) return res.status(409).json({ error: 'This free offer is no longer available. No MineCreds were spent.' });
    if (nitro && !freeClaim && canClaimFreeNitro(req.minecordUser)) return res.status(409).json({ error: 'You can claim Nitro for free. Reopen the shop to see the free offer.' });
    if (nitro && !freeClaim && !canOfferNitro()) return res.status(409).json({ error: 'MineCord Nitro is not available yet.' });
    if ((data.shop.inventory[userId] || []).some(entry => entry.itemId === item.id)) {
      return res.status(409).json({ error: 'You already own this item.' });
    }
    const unlimited = hasUnlimitedCredits(req.minecordUser);
    const waivePrice = freeClaim || (unlimited && !nitro);
    if (!quoteMatches(waivePrice ? 0 : item.price, nitro && !freeClaim ? NITRO_REBATE : 0)) return changedQuote();
    // Direct purchase clients also get the one-time starting balance;
    // complete it atomically with the first debit, not in a separate save.
    const before = structuredClone(data.shop);
    if (!nitro) grantDemoCredits(req.minecordUser);
    const balance = data.shop.balances[userId] || 0;
    if (!waivePrice && (!Number.isSafeInteger(balance) || balance < item.price)) {
      data.shop = before;
      return res.status(400).json({ error: 'Not enough MineCreds.' });
    }

    if (!waivePrice) data.shop.balances[userId] = balance - item.price;
    data.shop.inventory[userId] ||= [];
    data.shop.inventory[userId].push({ itemId: item.id, equipped: false, ownedAt: Date.now() });
    const transaction = {
      id: createId('txn'),
      userId,
      itemId: item.id,
      amount: waivePrice ? 0 : -item.price,
      kind: freeClaim ? 'nitro_free_claim' : waivePrice ? 'owner_purchase' : 'purchase',
      idempotencyKey: key,
      createdAt: Date.now()
    };
    data.shop.transactions.push(transaction);
    let rebate;
    if (nitro && !freeClaim) {
      rebate = {
        id: createId('txn'),
        userId,
        itemId: NITRO_ITEM_ID,
        amount: NITRO_REBATE,
        kind: 'nitro_rebate',
        purchaseId: transaction.id,
        idempotencyKey: null,
        createdAt: transaction.createdAt
      };
      data.shop.balances[userId] += NITRO_REBATE;
      data.shop.transactions.push(rebate);
    }
    data.shop.idempotency[idempotencyKey] = transaction.id;
    if (!persistShop(res, before)) return;
    if (nitro) onCosmeticsChanged?.(req.minecordUser);
    res.status(201).json({ transaction, rebate, balance: data.shop.balances[userId] || 0, inventory: inventoryFor(userId), unlimitedCredits: unlimited, replayed: false });
  });

  app.post('/api/shop/equip', requireAuth, (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    if (!canUseShop(req.minecordUser)) return res.status(403).json({ error: 'Complete onboarding before buying or equipping cosmetics.' });
    const item = CATALOG_BY_ID.get(req.body?.itemId);
    const equipped = req.body?.equipped;
    if (!item?.slot || typeof equipped !== 'boolean') return res.status(400).json({ error: 'Choose an available cosmetic and an equip state.' });
    const userId = req.minecordUser.id;
    const inventory = data.shop.inventory[userId] || [];
    const owned = inventory.find(entry => entry.itemId === item.id);
    if (!owned) return res.status(403).json({ error: 'You must own this cosmetic before equipping it.' });
    const before = structuredClone(data.shop);
    if (equipped) {
      for (const entry of inventory) {
        const other = CATALOG_BY_ID.get(entry.itemId);
        if (other?.slot === item.slot) entry.equipped = false;
      }
    }
    owned.equipped = equipped;
    if (!persistShop(res, before)) return;
    if (item.slot !== 'pet-accessory' && onCosmeticsChanged) onCosmeticsChanged(req.minecordUser);
    else if (item.slot === 'title') onTitleChanged?.(req.minecordUser);
    res.json({ inventory: inventoryFor(userId), title: equippedTitle(data, userId), cosmetics: equippedCosmetics(data, userId) });
  });
}

module.exports = { hasNitro, grantNitroToConfiguredOwner, CATALOG, DEMO_CURRENCY, INITIAL_DEMO_CREDITS, initializeShop, equippedTitle, equippedCosmetics, companionCosmetics, shopRoutes };
