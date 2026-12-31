/* The three meal choices on the sign-up (option names exactly as in Notion's "Meals" field). */
export const MEAL_OPTS = [
  ["Breakfast", "Breakfast (7:45am-8:45am)"],
  ["Lunch", "Lunch (main meal - right after the Morning Class)"],
  ["Supper", "Supper (soup +... 5:00pm-5:45pm )"],
] as const
export const NO_MEALS = "No Meals"
/* which of the three a person takes, from what is stored */
export const takes = (stored: string[]) => MEAL_OPTS.map(([, full]) => stored.includes(full))
/* what to store for a set of three ticks: the meals, or "No Meals" when none is ticked */
export const mealsProp = (on: boolean[]) => {
  const names = MEAL_OPTS.filter((_, i) => on[i]).map(([, full]) => full)
  return { type: "multi_select", multiSelect: (names.length ? names : [NO_MEALS]).map(name => ({ name })) }
}
