/* One course table for every kitchen board: the order dishes appear in a meal, and the lunch colours.
   [background, text, order]. Unknown courses go last, in neutral grey. */
export const COURSE: Record<string, [string, string, number]> = {
  "Breakfast hot": ["#fff8ea", "#7a4a05", 1], "Breakfast continental": ["#f3ece0", "#6b4f2a", 2], "Brunch sweet": ["#fde4f1", "#9d174d", 3],
  Appetizer: ["#efe8ff", "#5b2bc4", 4], Soup: ["#fff1c2", "#7a5200", 5], Salad: ["#e4f6d9", "#3f6212", 6], Bread: ["#f3ece0", "#6b4f2a", 7],
  Main: ["#ffe9d6", "#9a3412", 8], Banquet: ["#ffe9d6", "#9a3412", 8], Side: ["#dbf3f1", "#0f5e58", 9], Supper: ["#eef4ff", "#1d4fb8", 10],
  Dessert: ["#fde4f1", "#9d174d", 11], Drinks: ["#e0ebff", "#1d4fb8", 12],
}
export const courseOrder = (c: string) => COURSE[c]?.[2] ?? 50
/* courses shown in the planner's colour key */
export const LEGEND: [string, string][] = [["Soup", "Soup"], ["Salad", "Salad"], ["Bread", "Bread"], ["Main", "Main"], ["Side", "Vegetables & sides"], ["Dessert", "Dessert"]]
