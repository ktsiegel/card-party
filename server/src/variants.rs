//! The variants that players can choose: hanabi-live's curated ones, and one more.

use hanabi_engine::{Variant, add_variant, recipe_name, variant_from_recipe};
use serde::Deserialize;
use std::sync::LazyLock;

/// Every recipe in the list. "No Variant" is first, and the engine already has it as number 0.
pub static RECIPES: LazyLock<Vec<String>> = LazyLock::new(|| {
    #[derive(Deserialize)]
    struct Group {
        recipes: Vec<String>,
    }
    let json = include_str!("../../vendor/hanabi-live/packages/data/src/json/curatedVariants.json");
    let groups: Vec<Group> = serde_json::from_str(json).expect("the list is valid JSON");
    let curated = groups.into_iter().flat_map(|group| group.recipes);
    // Rainbow as a sixth suit. In hanabi-live's list, it takes the place of purple.
    curated.chain(["r-y-g-b-p-ra".into()]).collect()
});

/// A variant from the list. `find` is the only way to make one. The engine never frees a variant,
/// so one from a player could fill the memory.
#[derive(Clone, Copy)]
pub struct CuratedVariant(&'static Variant);

impl CuratedVariant {
    /// The variant with exactly this recipe. The engine's `Options` can then use its ID, which can
    /// mean another variant after the list changes, so save the recipe instead.
    pub fn find(recipe: &str) -> Option<Self> {
        let id = RECIPES.iter().position(|listed| listed == recipe)?;
        let variant = recipe_name(recipe)
            .and_then(|name| variant_from_recipe(recipe, id as u32, &name))
            .and_then(add_variant);
        Some(Self(variant.expect("the tests add every variant")))
    }

    pub fn engine_variant(self) -> &'static Variant {
        self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::Recipe;
    use hanabi_engine::{Options, ensure_deck_deals, every_variant};

    #[test]
    fn only_listed_variants_reach_the_engine() {
        assert_eq!(RECIPES.len(), 63);
        for recipe in RECIPES.iter() {
            let variant = CuratedVariant::find(recipe).unwrap().engine_variant();
            assert_eq!(variant.recipe, *recipe);
            assert!(Recipe::try_from(recipe.clone()).is_ok());
            for num_players in 2..=5 {
                let options = Options {
                    num_players,
                    variant_id: variant.id,
                    ..Options::default()
                };
                ensure_deck_deals(&options).unwrap();
            }
        }
        // The second one is valid, but not on the list. The third is a listed one in another order.
        for recipe in ["", "r-y-g-b-bk", "y-r-g-b-p", "R-Y-G-B-P"] {
            assert!(CuratedVariant::find(recipe).is_none(), "{recipe}");
        }
        assert_eq!(every_variant().unwrap().len(), 63);
    }
}
