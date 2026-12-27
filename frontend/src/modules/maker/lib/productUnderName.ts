/**
 * The product a recipe makes, for the line under the recipe's name; undefined
 * when it would repeat the name.
 */
export function productUnderName(recipe: {
  name: string;
  output_template_name?: string | null;
}): string | undefined {
  const product = recipe.output_template_name?.trim();
  if (!product) return undefined;
  return product.toLocaleLowerCase() === recipe.name.trim().toLocaleLowerCase()
    ? undefined
    : product;
}
