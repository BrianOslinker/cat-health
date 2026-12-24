import type { FoodTypeDTO } from '../schemas/api/foods.ts';

/** A day's food in whole grams: what to aim for, and the range around it. */
export interface Serving {
  target: number;
  lower: number;
  upper: number;
}

/** A kcal band as grams of a food, or null when the food's calories are not known. */
export function servingGrams(
  kcal: Serving,
  caloriesPer100g: number | null,
): Serving | null {
  if (caloriesPer100g === null || caloriesPer100g <= 0) return null;
  const grams = (value: number) => Math.round((value / caloriesPer100g) * 100);
  return {
    target: grams(kcal.target),
    lower: grams(kcal.lower),
    upper: grams(kcal.upper),
  };
}

/** Whether a food can be a cat's whole diet, which is what a daily amount assumes. */
export function isCompleteFood(food: { food_type: FoodTypeDTO }): boolean {
  return food.food_type === 'complete_dry' || food.food_type === 'complete_wet';
}

/**
 * The food a cat's daily amount is worked out in: the chosen one, or the only
 * complete food there is. Null when there is none, or several and no choice.
 */
export function mainFoodOf<Food extends { id: number; food_type: FoodTypeDTO }>(
  foods: readonly Food[],
  chosenId: number | null,
): Food | null {
  const complete = foods.filter(isCompleteFood);
  const chosen = complete.find((food) => food.id === chosenId);
  if (chosen) return chosen;
  return complete.length === 1 ? complete[0] : null;
}
