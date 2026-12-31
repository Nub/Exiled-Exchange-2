---
title: Profit crafting
---

Plans how to turn an item into something that sells for more than it costs to make, and lists every step. You do the crafting yourself. Open it with the <i>hammer</i> icon in the overlay menu.

## Modifiers and item levels

Hover over an item and press `Ctrl + M` to list every modifier its base can have. Without an item, open the window with the <i>list</i> icon and choose a base.

- Each modifier shows the best tier for this item level, the item level that tier needs, and the odds. Click it to see every tier.
- Modifiers on the item go first. An orange line shows when the best tier needs a higher item level.
- Change the item level to see what another base could have.
- Search looks for words in the text and for tags such as `elemental`.

Modifiers that come only from desecration or from Perfect and corrupted essences are listed separately. Jewels, flasks, charms and tablets are not covered.

## Crafting guide

Hover over a normal, magic or rare item and press `Ctrl + G`. The guide:

1. reads which modifiers are worth keeping and which slots are free,
2. picks two targets that fit what the item already has: a cheap one, and a high end one with six modifiers of the two best tiers,
3. searches the trade site for the prices of the finished item and of those that turn out worse,
4. finds the steps that earn the most per item when you craft many of them.

Click a target to see its steps. Each one shows what to use, the chance that it works, what to do if it doesn't, and the risk of losing a modifier you want.

It plans for batches, so it doesn't try to save every item. When finishing one costs more than it adds to the price, the guide tells you to sell it or to drop it and take the next base. It also counts your time, about 0.005 divine per click and 0.1 divine per base, so it doesn't suggest hundreds of tries with the cheapest orbs. This time is not included in the costs you see.

A magic item with one of the two best tiers of a wanted modifier starts with the high end target, and with a Perfect Orb of Augmentation. When the finished item sells for too little to pay for that orb, the guide uses a cheaper one and tells how much the Perfect one would lose.

The guide warns when the base is weak. For body armour, good bases are those with the highest defences and those of the highest level, which have an implicit modifier. For other armour, shields and foci, these are the two with the highest defences. It can't tell for weapons and jewellery.

Press `Ctrl + G` on the item again after every step. The plan continues from what you got, without new trade searches. The next base of the same type follows the same plan. The guide stays over the game after `Ctrl + G`, and hides with the other windows when you close the overlay. **New plan** forgets the target and starts from the item as it is.

### Recipes to repeat

**Find recipes** checks white bases at item level 82 and lists those that earn a profit, the best first. Choose what to look for:

- **Magic bases**: a white base with one or two modifiers of the best tier, sold as a magic item for others to craft on. Checks amulets, rings, belts, weapons, quivers and armour.
- **Exceptional**: the same with Exceptional white bases, which have one more socket than normal, or more than 20% quality. Jewellery and quivers can't be Exceptional.
- **Rare items**: finished rare items, both cheap and high end.

The trade site limits searches, so all three together can take more than an hour. You can play in the meantime, and the best recipes so far are already in the list. The list is kept until the next search.

Click a recipe to use it, then press `Ctrl + G` on every base you craft. **Batch of 10** is how often ten bases together end with a profit.

Magic bases are priced by searches for the same base, item level and modifiers. The app searches for every modifier alone and for the best prefix together with the best suffix, and estimates other pairs from these. An unwanted modifier in the other slot takes 30% off the price, which is a guess.

Bows, maces and other martial weapons are checked only as magic bases, because the app doesn't know the damage of their bases and can't tell what a finished one is worth. The guide works when you hover over one.

### What it can use

- Orbs of Transmutation, Augmentation, Alchemy, Annulment, Regal, Exalted and Chaos Orbs with their Greater and Perfect versions
- Greater and Perfect Essences, Essence of Hysteria
- Omens of Exaltation, Greater and Catalysing Exaltation (with catalysts), Annulment, Erasure, Whittling, Crystallisation, Necromancy, Light, Abyssal Echoes, and of the three liches
- Desecration with Preserved and Ancient bones, for both desecrated and usual modifiers
- Fracturing Orbs
- Reforging with Forgemarks

Anything that has no market price in your league is left out. Alloys, Fluxes, Bloodvials, Hinekora's Lock and corruption are not planned, because their results or odds are not known well enough.

### How far to trust it

- The game doesn't publish the odds. They come from weights estimated by the community (Craft of Exile), so treat the cost as a rough average.
- **Set aside** is what four out of five batches stay below, together with the price of the bases.
- At the Well of Souls, one of three options is assumed to be a desecrated modifier, and the other two usual ones.
- Unfinished items with a mix of modifiers that wasn't searched for are priced by the closest one, at a discount.
- The price of the finished item comes from asking prices of similar items. Check by hand when it's shown in orange.
- Jewels, flasks, charms and tablets are not covered.

## Forgemaster's Bench

A window of its own, open it with the <i>fire</i> icon in the overlay menu. It compares market prices for every upgrade of three identical items into one of the next tier: Liquid Emotions, Essences and Runes up to Greater. Click a craft to see what to buy, how many times to forge and what to sell.

- The second line of each craft shows what to buy, how many, and the price of one that the cost is calculated from. For cheap items it also has the ratio, `0.133 ex (7.5 : 1)` means 7.5 items for one Exalted Orb.
- These are Currency Exchange prices collected by poe.ninja, not read from the game. The top of the window tells when the app loaded them. Compare them with Ange's before you buy.
- **Make** is how many you can craft without moving the market. `?` means that the item is rarely traded.
- Crafts that earn less than 10% are hidden, this can be changed in the settings.
- Recipes with a random result, such as Soul Cores and Catalysts, are not included.

## Why doesn't it craft by itself?

[Rules of the game](https://www.pathofexile.com/developer/docs) allow only one action per key press. Automatic crafting could get your account banned.
