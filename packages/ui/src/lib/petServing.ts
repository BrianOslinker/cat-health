import {
  isCompleteFood,
  mainFoodOf,
  servingGrams,
  type GetDietaryNeedsResponse,
  type GetFoodDTO,
  type Serving,
} from 'shared';

/** How much to feed a cat a day, or what is missing to say. */
export type PetServing =
  | { kind: 'grams'; food: GetFoodDTO; grams: Serving; kcal: number }
  | { kind: 'no_calories'; food: GetFoodDTO }
  | { kind: 'choose_food' };

/** Null when she has no tracked food band, or there is no complete food to feed. */
export function petServing(
  needs: GetDietaryNeedsResponse,
  foods: readonly GetFoodDTO[],
): PetServing | null {
  const { tracked, band } = needs.food;
  if (!tracked || !band) return null;

  const food = mainFoodOf(foods, needs.main_food_id);
  if (!food) {
    /* Several to choose from, or none at all. */
    return foods.some(isCompleteFood) ? { kind: 'choose_food' } : null;
  }
  const grams = servingGrams(band, food.calories_per_100g);
  if (!grams) return { kind: 'no_calories', food };
  return { kind: 'grams', food, grams, kcal: band.target };
}

/** A food by its brand and name. */
export function foodTitle(food: Pick<GetFoodDTO, 'brand' | 'name'>): string {
  return food.brand ? `${food.brand} ${food.name}` : food.name;
}
