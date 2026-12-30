/**
 * A cat's place in a box, for as many as the firmware can tell apart. It names
 * the fields the box sends and takes, and orders are stored under them.
 */
export const BOX_CAT_SLOTS = [1, 2, 3, 4, 5] as const;
type BoxCatSlot = (typeof BOX_CAT_SLOTS)[number];

export const catNameKey = (slot: BoxCatSlot) => `cat${slot}` as const;
export const catWeightKey = (slot: BoxCatSlot) => `cat${slot}_kg` as const;
export type BoxCatWeightKey = ReturnType<typeof catWeightKey>;

/** The same value under a key of each cat. */
export const forEachCat = <Key extends string, Value>(
  keyOf: (slot: BoxCatSlot) => Key,
  value: Value,
) =>
  Object.fromEntries(
    BOX_CAT_SLOTS.map((slot) => [keyOf(slot), value]),
  ) as Record<Key, Value>;
