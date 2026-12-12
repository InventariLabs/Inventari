# Cured meats — an example module

A butcher keeps the curing salt per kilogram of meat on a recipe, within the
nitrite limit, and makes a batch by weighing the meat: the module sizes the
batch from it, keeps a log of readings on the batch, and puts the statement a
cured meat's label carries after the ingredient list. It is the worked example
of [`MODULES_GUIDE.md`](../../MODULES_GUIDE.md), "Extending another module",
for production, and a community module like any other: it imports the platform
only through the module SDK (`app.core.module_sdk`), the contract DTOs
(`app.core.contracts`), the public Core API (`app.core.public_api`) and
production's public API (`app.modules.maker.maker_api`), and the test suite
installs it with `module install`.

What it plugs into production, and where:

| Entry point | Here |
|---|---|
| A panel on the recipe page (`maker_recipe_extra`) | `examples/cured_meats/frontend/module.ts`, `examples/cured_meats/frontend/components/CuringCalculator.tsx` |
| A section on the batch page (`maker_batch_extra`) | `examples/cured_meats/frontend/module.ts`, `examples/cured_meats/frontend/components/CuringLog.tsx` |
| Its own fields on a recipe and a batch (`set_module_data_async`) | `examples/cured_meats/backend/router.py` |
| A batch sized from a base ingredient (`create_batch_async`) | `examples/cured_meats/backend/router.py` `make_batch` |
| Production's events (`maker.batch_started`, `maker.portion_added`, `maker.batch_finished`) | `examples/cured_meats/backend/seams.py` `start` |
| Label rules (`register_label_rules`) | `examples/cured_meats/backend/seams.py` `label_rules` |

The module never posts stock: the batch it creates is started, filled and
finished in Production like any other.

## Trying it

```bash
docker compose exec backend uv run python manage.py module install \
  /repo/examples/cured_meats --allow-unsigned
docker compose restart backend
docker compose restart frontend
```

The module requires Production, so enable *Production* first, then *Cured
meats* for the organization. Open a recipe that has the meat as a line: the
panel there takes the grams of salt per kilogram (the module refuses more than
30), and makes a batch from the kilograms of meat on the scale. The meat's
quantity on the recipe line is read in kilograms.
