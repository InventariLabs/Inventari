# Inventari — User Guide

This guide walks through Inventari the way you meet it: first the account and
the workspace, then the locations you keep things in and the products on them,
and then one chapter per area — the kitchen, equipment, the warehouse,
purchasing, production and sales. Names of screens, tabs and buttons are
written the way the English interface shows them, in **bold**.

The pictures come from two places, as in the [gallery](GALLERY.md): the
launcher, the product list, the warehouse and the purchase order are a
wholesaler set up and entered through the application; the label pool, the
module store, equipment, rentals, the kitchen, production, sales, the order
link and the stock take are the demo organization, rebuilt from its seed. The
gallery shows more of them.

What you see depends on two things:

- **Which modules are switched on** for your organization. A module that is
  off has no tile, no tab and no button anywhere. Administrators switch them in
  **Settings → Modules** (chapter 14).
- **Your role.** Administrators see everything, including the settings. Other
  roles see the screens their permissions allow, and read-only screens say so.

## Contents

1. [Getting started](#1-getting-started)
2. [Locations](#2-locations)
3. [Products](#3-products)
4. [Scanning](#4-scanning)
5. [Labels](#5-labels)
6. [Stock levels, batches and movements](#6-stock-levels-batches-and-movements)
7. [Stock takes](#7-stock-takes)
8. [The kitchen: recipes, meal plans and shopping lists](#8-the-kitchen-recipes-meal-plans-and-shopping-lists)
9. [Equipment](#9-equipment)
10. [Warehouse](#10-warehouse)
11. [Purchase orders](#11-purchase-orders)
12. [Production](#12-production)
13. [Partners and approvals](#13-partners-and-approvals)
14. [Settings and administration](#14-settings-and-administration)
15. [Statistics](#15-statistics)
16. [Sales](#16-sales)
17. [Order link](#17-order-link)
18. [Key ideas](#18-key-ideas)

---

## 1. Getting started

### 1.1 Your account

- **The first account on a new installation becomes its administrator.** The
  install command creates it for you, asking for its email and password
  ([QUICK_DEPLOY.md](../QUICK_DEPLOY.md)). On an installation that has no
  account yet, open the address, choose **Create new account**, and fill in
  **Email address**, a **Full name (optional)** and a password of at least 8
  characters with a lowercase letter, an uppercase letter and a digit. Do this
  before you tell anyone the address — [DEPLOYMENT.md](../DEPLOYMENT.md)
  shows how to create the account from the server before the address is
  public.
- **A development install already has one.** `make dev-up` creates an
  administrator and prints its email and password when it finishes. On a
  server, `manage.py user create-admin` does the same from the command line.
- **Everyone else is invited.** An administrator sends an invitation from
  **Settings → General → Invite User** (chapter 14). The invited person opens
  the link, creates an account and lands in your organization with the role the
  invitation named. An invitation is valid for 7 days and only for the email
  address it was sent to. Inviting an address that has not joined yet renews
  its invitation: the link stays the same, with the role you chose last and
  another 7 days.
- **You may already have an account to sign in with.** When the installation is
  connected to Google, Microsoft, Keycloak, authentik or another OpenID Connect
  provider, the sign-in page has a button for it, and an invited person needs no
  password here. The instance's superuser sets it up under **Settings →
  Sign-in**; see [SIGN_IN_PROVIDER.md](SIGN_IN_PROVIDER.md).

The sign-in page also offers **Request access**. A request is decided by the
instance's superuser — the first account created on the instance, unless the
operator named another — who alone is notified about it and sees it under
**Settings → General → People**. An
approved request creates an account with an organization **of its own**, not
a place in yours — to bring someone into your organization, invite them.

### 1.2 Choosing how you work

A new organization starts with a short setup, **Choose your workspace mode**. Only an
administrator can complete it; anyone else sees *Only an administrator can set
this up*.

| Choice | What it switches on |
|---|---|
| **Food & Home** | Recipes, Shopping Lists, Stock Takes, Statistics, nutrition data and photo recognition. Starts with the locations *Fridge*, *Shelf A* and *Freezer*. |
| **Equipment & Warehouse** | Equipment Tracking, Warehouse, Purchase Orders, Partners, Approvals, Stock Takes and Statistics. Starts with *Main Warehouse*, *Equipment Store* and *Quarantine*. |
| **Custom** | Only what is always on (products, locations, categories, statistics and label printing) and Stock Takes. Starts with one location, *Main Storage*. |
| **Just one module** | One module is the whole app and everything else steps back (focus mode — see [Focus mode](FOCUS_MODE.md)). A second step, **Which module?**, lists the modules that can stand on their own: Equipment Tracking, Production, Recipes, Rentals and Warehouse. |

The first three land on the launcher (section 1.3) — a mode colours the app, it
does not decide where it opens. **Just one module** lands in the module you
picked.

Under the choices, name the organization and pick its **Currency** and **Country**; the country
is prefilled from the browser's language where it suggests one, and sets the
standard tax rate and partner rules of the organization's documents. **Equipment & Warehouse**
and **Custom** then show a second step, **What should it start with?**, where
you tick modules on or off — for example Sales, Order link, Production,
Warehouse, photo recognition, API keys or webhooks. Ticking a module also ticks
what it needs, and a module that another ticked one needs stays on until you
untick that one. **Get started** applies everything.

Nothing here is final. Modules can be switched at any time (**Settings →
Modules**), and the whole choice can be changed later in **Settings →
Workspace mode** (chapter 14).

### 1.3 Finding your way around

- **The launcher** (click the Inventari logo) shows one tile per module. On a
  desktop you can drag tiles to reorder them. A tile carries a small badge when
  its module has something to show — *needs attention* on Inventory,
  *warranties ending soon* on Equipment Tracking, *to do today* on Warehouse.
  Beside the tiles, when there is something to show, are **To do** — stock
  takes in progress and, for people who may decide them, approvals waiting —
  and the places you **Recently visited**.
- **The module switcher**, next to the logo inside a module, jumps between
  modules without going back to the launcher.
- **The link over a page's title** (**‹ Assets**, **‹ Orders**) goes one level
  up, to the screen it names. On a phone the arrow in the top bar goes back.
- **Search** — the **Search or jump to…** box, or ⌘K / Ctrl+K — finds products
  by name, brand, barcode, label code or serial number, recipes and
  equipment when those modules are on, and with Sales on an order by its
  number or its customer's name. It also lists every module under
  **Switch to**, and has **Quick actions**: **Add new product** and
  **Scan barcode** — and, with the Warehouse module on, **Scan document**, and
  with Sales on, **New order** (chapter 16). While Sales is off, an
  administrator who searches for an order is offered to switch it on, and the
  start screen shows them a **Take an order** tile that leads to the same
  place. With Sales on, the **Sales** tile opens the list of orders that wait
  for someone.
- **The bell** holds your notifications. Unless your administrator has changed
  it, one you have read goes after 90 days and one you have not after a year.
- **The screen icon** switches between **Light**, **Dark** and **Follow system**.
  The choice is kept by this browser.
- **The language selector** (EN, PL, DE, FR, ES, PT — Português (Brasil) — and
  RU — Русский) is saved to your account. Russian is a community translation:
  the menu shows beside its name how much of the interface is translated, and
  the rest is in English.
- **Your avatar** opens **My profile**, **About**, the **User guide** and
  **Log out**.
- **As an app.** Chrome and Edge offer **Install**, on a computer and on
  Android; on an iPhone or iPad, use *Add to Home Screen*. Inventari then has
  its own icon and opens without the browser's address bar. It still needs a
  connection: there is no offline mode.

![The launcher: "Welcome, Olivia", the profile Equipment & Warehouse, and the wholesaler's modules grouped into essentials — inventory with one thing needing attention and the warehouse with five things to do today — and business: equipment tracking, approvals, purchase orders and partners, above settings, a Take an order tile and Browse Modules](images/launcher.webp)

On a phone, the top bar keeps search, the bell and the avatar; settings, the
theme and the language move into the avatar menu (**Settings**,
**Appearance**, **Language**). Inside Inventory, a bar at the bottom offers
**Overview**, **Scan** and **More** — the last one holds the rest of the tabs
and links to the other modules.

![The launcher on a phone: "Welcome, Olivia", the profile Equipment & Warehouse and the modules as tiles — inventory with one thing needing attention, the warehouse with five things to do today, equipment tracking, approvals, purchase orders, partners and settings, then Take an order and Browse Modules](images/mobile-launcher.webp)

---

## 2. Locations

Everything in Inventari sits somewhere. Locations form a tree of any depth —
a building, a room, a cabinet, a shelf — and a product can sit at any level,
not only on the lowest one.

### Where locations are managed

**Inventory → Locations** lists them: the locations that no module owns. A
location that belongs to a module, such as the equipment rooms, stays out of
that list until **Show module data in general lists** is switched on under
**Settings → General** (chapter 14). **Equipment Tracking → Locations** offers
a narrower view over the same tree: the locations that hold equipment
(similarly **Equipment Tracking → Categories** shows the equipment ones).

### Adding and arranging

- **Add location** starts a short wizard: *Where do you keep your things?*,
  *What is inside this location?*, and optionally *How to track products
  here?* — which fields the products in this location ask for.
- The **Locations** screen shows the whole tree beside the selected location.
  Drag a location onto another, or use **Move to…** (with **Top level** in it)
  in a row's menu, add a child with **Add location inside**, or delete one
  from its **Settings** tab (its children move up a level).
- Click a location in the tree to open it in the pane on the right. It shows
  what is in it under the tabs **Contents**, **Products**, **Settings** and
  **Moves** (the last only with a module that records movements, chapter 6),
  and offers **Add location inside**, **Add product here** (with the location
  already filled in), **Move to…** and — once the location has a code —
  **Download label**, which downloads the location's QR label, with **Send to
  printer** beside it once a print agent is connected (chapter 5).
- The **Settings** tab lets you rename the location, describe *How to get
  there*, choose its location type and tracked fields, add custom fields and
  put it under another parent (**Lies in**). Its *Walk order* number — the
  order picking visits locations in (10.3) — is set with the warehouse's
  **Location settings**, below.

### Location codes

Every location has a code, printed on its label. Scanning it tells Inventari
where you are standing, so products you add next go there by default
(chapter 4), and a picking or receiving session knows which shelf you are at
(10.3). A code is the sticker, not the name: renaming a location never changes
its code.

How codes are made depends on how you work (1.2), and is set per warehouse —
a location at the top of the tree:

- **At home** (*Food & Home*) codes are drawn at random, such as `LOC-7KQ2`.
  For a pantry the code is only a code, and it is printed as a QR label.
- **In a business** (*Equipment & Warehouse*, *Custom*) codes follow the
  tree, so a person reads the place off the sticker without scanning:
  `A-02-01` is zone A, rack 2, level 1. A new location under a numbered one
  takes the next code among its neighbours — the second rack in zone A is
  `A-02`, the first level on it `A-02-01`. A number is never one an old
  sticker still carries, and a location you type a code for keeps it.

The **code template** says how. Each level below the warehouse has a
placeholder, with a separator between them: `{zone}` gives letters (A, B, …,
Z, AA), `{rack:02}` numbers padded to two digits (01, 02, …). The business
default is `{zone}-{rack:02}-{level:02}`; a template of your own might be
`W2/{aisle:03}.{bay}`. A prefix alone, such as `LOC`, draws random codes. A
level deeper than the template draws a random code too.

With the **Warehouse** module on, all of this is done in **Warehouse →
Codes and labels** (under **More** on a phone), so a warehouse in
focus mode never leaves the module:

- The **Location codes** card names the warehouse's template. **Code
  template** changes it — or, left empty, goes back to the default of your
  way of working. Changing the template rewrites no code.
- **Renumber by template** gives every location of the warehouse that does not
  read like the template yet the code its place in the tree gives it, family
  by family in walk order; a code that already reads right stays as it is.
  **Give template codes** in the selection bar does the same for the ticked
  locations and everything under them, numbering what is left after the
  highest code — the way to number a rack set up before its zone had a code.
- **Old stickers keep scanning.** When numbering changes a code, the old one
  stays behind as a label in the pool pointing at the same location, so the
  sticker on the shelf still names it in receiving, picking and stock takes
  until you replace it. The card lists those locations with their old and new
  codes: **Print new labels**, stick them on, then **Mark as replaced**.
- **Print labels for this list**, beside the warehouse picker, prints the
  labels of the locations the list shows; **Print labels** in the selection
  bar prints those of the ticked ones. A label shows the code large,
  in Code 128 that a USB 1D scanner reads, the location's name under it and,
  if you tick it, a QR beside the bars for a phone camera. **Download** gives
  the image; **Send to printer** goes to the print agent (chapter 5).

**From home to business.** Switching your way of working from *Food & Home*
to a business mode (**Settings → Workspace mode → Modules the organization
sees**, chapter 14) keeps every code, and every sticker keeps scanning.
The switch says that renumbering is available; nothing is renumbered until
you choose **Renumber by template**.

A QR sticker printed earlier carries a web address. A 2D hardware scanner
types that whole address into the field, and every scan field in the
warehouse reads the code back out of it, so old QR stickers name their shelf
there too.

### Archiving and deleting

- **Archive** takes a location out of use. If it still holds products, you
  choose where they go first. Locations inside it are not archived with it
  and keep their own products. An archived location comes back with **Restore**
  on the **Archived locations** page, linked under the tree.
- **Delete** works only on a location that holds nothing, that no recorded
  movement has ever passed through and that no equipment is or was ever checked
  out to. While products stand in it, **Delete** is disabled with *Cannot
  delete: first remove or move the products.* For a location with past
  movements or check-outs, Inventari tells you to archive it instead.

### Capacity

With the **Warehouse** module on, a location's **Settings** tab also shows its
**Location settings** — the walk order, whether different products may stand
there, the limit per product and how full it is — with **Set up location** to
change them. Receipts use those limits when they decide which shelf goods go
to (chapter 10).

On a shelf with several products, each product's limit is its own room, and
the shelf is full when the shares add up to 100%: 20 of 40 bags of rice and
25 of 50 kg of plums fill it. A product without a limit adds no share; the
occupancy says that part of the shelf is not counted.

**Occupancy**, linked from the warehouse's **Configuration** (chapter 10), shows
every location at once with its fill. On a phone it shows one level at a time:
tap a location to see what is inside it, and the link above its name, or the
phone's back button, goes one level up. A shelf opens its products and
**Set limits for this location**. A search or a filter there looks through the
whole warehouse, whichever level you are on.

### A location at a partner

Goods you leave with someone else — jars on a café's counter, prints in a
gallery, tools at a client's site — can stay in Inventari as a location of
their own. In the location's **Settings**, **At a partner** names the partner
it stands at (any partner from the directory, with the **Partners** module on).
The link reaches every location inside it.

The goods there are still yours: they count in your stock and its value, and
lists and pickers show the location as *Café Lipowa · at Lipowa*. What changes
is who is offered them. A reservation, a delivery or a batch that
names no location passes over them, and so does a delivery or an issue from a
warehouse the location stands in, unless it goes to that partner. Picking does
not send anyone there, the item search on a delivery offers them only when the
delivery goes to that partner, recipes do not count them as in the pantry, and
on **Stock levels** their row shows 0 available with the partner's name beside
it. A delivery from such a location goes to that partner only. Taking goods there
and back is an ordinary move.

The partner's sheet (chapter 13) lists what stands at their locations and how
it sold.

### Locations you do not create

Inventari keeps three locations of its own — *Consumed (Virtual)*, *Inventory
Loss (Virtual)* and *Production (Virtual)*, named in the interface language.
They stay out of the location lists and pickers. When a product is used up,
its record moves to one of them, which is how its history survives at zero
(chapter 3).

---

## 3. Products

### 3.1 Adding a product

**Inventory → Products → Add product** (or **Add new product** in search).
Only **Product name** and **Location** are required; everything else is
optional.

| Field | What it is |
|---|---|
| **Product name** and the photo box | The name, and a photo taken or chosen from the device |
| **Location** | Where it stands. **Manage locations** opens the list in a new tab |
| **Brand**, **Category** | A category can be created from the picker |
| **Shelf Location** | Free text, such as "Shelf A, rack 2" |
| **Quantity** and **Unit** | How much, in pieces, kilograms, litres, packs… |
| **Weight / volume per piece** | For products counted in pieces; the total is worked out for you |
| **Expiry date** | With shortcuts for 6 months, 1 year and 3 years. For a product whose card says how long it keeps, filled in for you (*How long a product keeps*, 3.5) |
| **Freeze date** | The day it went into the freezer. Set it, and a product whose card says how long it keeps frozen has its expiry date filled in from that day |
| **Purchase price per unit** | The price of one unit, not of the whole quantity |
| **Serial Number**, **Description / Notes** | |
| **SKU** | The product's own stock-keeping number, letters, digits, dashes, underscores and slashes, up to 50 characters, kept in upper case. Leave it empty and the organization's numbering gives one, where it is switched on. It belongs to the product: changing it on **Edit** changes it for every record of it, and the change is in the audit log |
| **Product code** | The barcode. Shown by default (a location that lists the fields it tracks decides for itself), and filled in for you when you add a product by scanning. A product that came without one gets one from **Generate code** (chapter 5) |
| **Other barcodes** | On **Edit** only: the further barcodes of the same product, from another supplier or in a new package. Type or scan one and press **Add**; a scan, an import and a search then find the product by any of them. Labels print the product code. A code another product already has is refused, and so is a carton's |

Some fields appear only where they make sense: a location can limit the
product form to its own tracked fields, and a category can add fields of its
own (**Additional Information**) or hide the food ones. A field a category marks
required is required everywhere: the form stops at it, and an API call or an
import row without it is refused with the field's name.

Good to know:

- **The last location and category are remembered** for the next product. A
  banner says so, with **Clear** to start fresh.
- **There is no duplicate warning.** Saving again adds another record. If the
  barcode, or the name and brand, match a product you already have, the new
  record is filed under that same product, so stock levels and history add up.
  An import is different: it always runs in a match mode, and by default
  (**Overwrite**) a row about stock you already have is written onto that
  record, its quantity and name included. Choose **Leave alone** to skip such
  a row or **Add anyway** to add it as another record (*Importing a sheet*
  below). When a row adds a record to a product that carries its barcode, the
  record takes the product's name whatever name the row gives, and the
  import's result says so. A row is refused when its serial number is already
  on a record you have, or when no product carries its barcode but a live
  record of a different product wears it.
- **The same product entered twice** can be made one. Open the entry you want to
  keep, choose **Merge with another product** behind the three dots and pick
  the other one. Its stock, stock value, batches and history move to the
  product you kept, and the barcodes of both, and the other one's SKU, scan as
  it. The name, prices and settings of the kept product stay; what it lacks is
  taken from the other.
  Reports of past months show both together. It cannot be undone, and it needs
  the permission to delete products. It is refused when the two are kept in
  different units, or when a batch both have differs in its dates or is held
  back.

**From a photograph.** With photo recognition on, the page has a **From photo**
tab: **Take Product Photo**, then **Analyze label**. It reads the name, brand, expiry
date, weight, nutrition and ingredients from the label and fills them in for
you to check; a category is filled only when it matches one you already have.
It needs an AI connection for *Read a product from a photo*
(**Settings → AI connections**, chapter 14).

**From a barcode.** Scan it (chapter 4). When the nutrition module is on and
your administrator has installed the Open Food Facts product database, an
unknown barcode fills in the name, brand and nutrition from it. That nutrition comes from a community
database: check it against the label, and see the note on allergens and nutrition in chapter 8. The
product's photo is not taken from it — that picture lives on Open Food Facts' own server, and showing it
would have your browser tell that server what you scanned — so add your own in the form if you want one.

### 3.2 The product list

- **Active** and **Archived** tabs, a search box, and **Filter** by location and
  category.
- Chips: **Needs attention** (the records behind that number on the
  overview), **Running low**, **Show out of stock** (records at zero), **Group by
  category**, **Recipe** when Production is on, and last **Only expiring soon**
  (within 7 days, today included) and **Expired** (when your locations track
  expiry). A list opened already narrowed by one of these two, from a
  statistics card or with Back, shows both first.
- The number above the list counts records, one per batch or shelf a product
  stands on, and names the number of products beside it where the two differ;
  in a *Food & Home* organization, whose list has a row for each product, it
  counts products. The category cards count products.
- Sorting by date added, name, quantity or expiry.
- **Import** reads XLSX or CSV, and can create missing locations and
  categories as it goes (more under *Importing a sheet* below). Its
  **Import from Grocy** tile moves a Grocy
  household in from Grocy's own database file, `grocy.db` in Grocy's `data`
  folder (in Docker, the volume mounted at `/config/data` or
  `/var/www/data`); Grocy itself writes no export. Before anything is written
  it shows what the file holds, what it would create and what stays in Grocy
  — recipes, chores, pictures, barcodes Grocy counts as a whole pack, whatever
  is switched off in Grocy and the like. A product keeps all its other
  barcodes, except one that a different product here already has. A product
  whose barcode is already on one here is added to that one, whatever the two
  are called; where the names differ, the pair is listed before the move and
  in its summary, so that a wrong barcode can be corrected first. Every batch of stock becomes a record with its
  best-before date, price, purchase date, shelf, store and opened mark, and
  each product keeps Grocy's default days sealed, after opening and frozen
  (only the days after thawing stay behind);
  prices are read in the organization's currency. With **Shopping lists** on,
  Grocy's shopping lists come across too; if they cannot be brought, the
  summary says so and counts their entries among what stays. Running the same
  file again adds only what is new. A row filed under a product you already have takes
  that product's name, and one whose unit cannot be converted into the
  product's is refused with both units named. **Export** downloads what the
  list currently shows as XLSX, with the SKU, description, stock alert, the
  values of the category's custom fields and each location as its full path;
  its second sheet says which columns an import reads back. Headings, units,
  built-in category names and that sheet are in your language (English where
  the language is a community translation), and a partly used package is
  written as the list shows it, in weight or volume with its **Package size**.
  An export of more than 5,000 records is prepared in the background: a notice
  says how far it has got, and the file downloads by itself when it is ready.

**Importing a sheet.** After the file is chosen, each product field is matched
to a column; the dialog suggests the columns of this app's own export and of
the exports of Odoo (products and stock), Sortly, inFlow, Zoho, Katana,
BoxHero and Homebox, and you can change any of them. Besides the fields of the
product form, a column can feed the **SKU**, the **Description**, the **Stock
alert** and a **Sublocation**.

- A product named by a SKU you already have is that product, whatever name the
  row gives it. A name written `[REF] Name`, as Odoo's stock export writes it,
  is read as the reference and the name only where a product already carries
  that reference; a bracket naming none is part of the name the sheet gives,
  so `[2 pcs] Batteries` arrives as written. A SKU holds letters, digits,
  dashes, underscores and slashes; a row with another code in the SKU column
  is refused and names it. Two rows with one name and two SKUs are two
  products.
- A file with no quantity column adds **Products only**: nothing is put into
  stock, and location, category, price, serial number and dates, which describe
  stock, are not read. Choose **One of each** to add one of every row's product
  instead. A file with a quantity column per location, headed `Qty(Shop)`, puts
  each filled cell into stock at that location.
- A row whose file names no location goes to the oldest real location the
  organization has; the virtual places where used-up stock goes are never
  chosen.
- A location may be written as a path, `Pantry › Shelf A`, `Pantry > Shelf A`
  or `WH/Stock/Shelf 1`, or split over a location and a sublocation column;
  missing levels are created one inside the other. Set **A slash in a
  location** to **Part of the name** when your names hold slashes.
- A category written as a path, such as `All / Saleable / Food`, takes its last
  step. A built-in category is also recognised by the name the screens show for
  it.
- A unit is read by its symbol, by common spellings such as `Units`, `ea` or
  `each`, and by the name the app gives it in any of its languages.
- **Rows about stock already here** decides what happens to a row that names
  stock you had before the upload, by its Position ID (the export writes one
  for every position), else its Label Code, else its SKU, else its barcode, else —
  when the row carries none of them — its name and brand:
  **Overwrite** (the default) writes its columns onto that position, including
  the quantity column as a stock correction movement; **Leave alone** skips
  it; and **Add anyway** adds it again. A Position ID or Label Code names one
  position wherever it stands: **Leave alone** leaves it where it is, and
  **Overwrite** moves it to the location the row names. A SKU or a barcode names a product, and the
  row's location says which of its positions is meant. Where the product has no
  position at that location, **Leave alone** adds the row there, so a corrected
  sheet can be uploaded whole, and **Overwrite** refuses the row and names the
  location. Several rows about one product write one position each, in the order
  the sheet lists them, and a row beyond the positions already here becomes a
  new position of that product; a lone row facing several positions it cannot tell
  apart, or one that names no location and fits several positions across
  shelves, is refused by **Overwrite**; its expiry date picks the batch where
  it names one. In a file with a quantity
  column per location, **Leave alone** adds the filled cells of the locations
  where a product named by SKU or barcode has no position and leaves the others,
  and **Overwrite** writes no
  stock into any location: it writes the other columns onto the product's
  position. In **Add anyway** mode, a file with any row that finds stock already
  here says how many of its rows will add their quantities again before it is
  imported.
- In **Overwrite** mode, a file that would change the quantity of anything
  already here says so before it is imported: how many products, and for the
  first few the product, the place and the number now and after, such as
  "Blue mug, Main warehouse: 6 → 10", with the rest counted. A row that leaves
  the quantity as it is does not count. **Process Import** is the confirmation;
  no second question follows. What only the import itself refuses, such as a
  serial number another position already has, is not foreseen.
- The logs keep the import apart from a change typed by hand. In a product's
  history, what an import added or changed reads **Import from** and the file's
  name, under the person who ran it and the API key, if one did. A quantity it
  overwrote is a movement with the source **Import**, still marked as a
  correction. The audit log gets one entry for the whole import — the file, the
  mode and how many rows were added, updated, skipped and failed — and the
  entries of the single records name the file too. What was imported before
  keeps the entries it had. All of this holds for a Grocy database and an
  equipment sheet as well; the warning is the product sheet's only.
- The result lists every row that was added, filed under a product already
  here, updated or left alone, with the product it was matched to and what
  matched it: a barcode, say, or the name.
- The result counts every refused row and lists the first few.
  **Download refused rows** gives all of them back in the format you uploaded,
  with your columns and the reason beside each: correct them and upload that
  file on its own. The partner, equipment, document-line and opening-stock
  imports offer the same file.
- A click or a tap on a row opens the product's card: its quantity,
  location, batch and expiry date, and its actions in words — **Remove 1 pcs.**
  (in the product's own unit; just **Remove** for g, ml and mg), **Add 1
  pcs.**, **Move**, **Set stock alert** (the minimum below which the product
  counts as running low), **Edit**, **Product details** and **Delete**. On a
  wide computer screen the card stays docked at the right beside the list;
  otherwise it opens as a sheet, on a phone from the bottom. The name is a
  link: a middle or Ctrl click opens the product's page in a new tab.
- In a *Food & Home* organization the card is usually the whole product's: it
  lists each entry with its amount, best-before date and location, marks the
  one to **Eat first** and totals them. Its actions include **Use**,
  **Add more**, **Edit product**, **Details and history** and **Delete
  product**.
- On a phone, the button at the end of the search field opens **Filters and
  sorting**, and **⋯** beside the title lets you select several products.
- On a phone, swipe a card to the right to remove an amount. Swipe it to the
  left to take all of it off stock: answer **Consumed** or **Thrown away**, and
  after five seconds, unless you press **Undo**, that is booked. A record that
  holds nothing has nothing to swipe off, and neither has a row that stands
  for several entries.
- Tick several rows to **Edit** their location, category, price, brand or
  expiry date in one go, to **Delete** them, or to **Print labels** with their
  barcodes (chapter 5).
- The list keeps its search, filters, sort order and page in the address of
  the page, as the other long lists do, so it survives a reload and can be
  bookmarked or sent to a colleague.

**Two people editing.** When a product or a warehouse document (10.3) is open in
two places at once and somebody else saves first, your save is refused instead
of overwriting their change, and the form says someone else saved it while you
were editing. Press **Refresh** to load what they saved — on a product your
changes stay in the fields you edited, on a document what you entered in this
form is not saved.

![The product list of the wholesaler, 19 positions, newest first: balsamic vinegar, two olive oils, three coffees and a loose-leaf tea, each with its brand, barcode, code and category, the shelf it is on, its quantity and its expiry date](images/products.webp)

![The wholesaler's products on a phone: each card with its quantity, barcode, code, shelf, category and expiry date](images/mobile-products.webp)

### 3.3 A product's page

Tabs: **Overview**, **Change history**, and **Movements** when movements are
recorded (chapter 6). When the product's total differs from this record's
quantity, **Overview** also shows **In all locations**, which opens **Stock
levels** for the product.

The actions are in the page header; on a phone, adding and removing stay in a
bar at the bottom of the screen and the rest are in the menu.

- **Add 1 pcs.** adds one of the product's unit. A record with a serial number
  has no such button.
- **Remove 1 pcs.** (**Remove** for g, ml and mg) opens the **Remove from
  stock** dialog (3.4), where you set the amount and the reason.
- **Move** moves the whole record to another location.
- **Set stock alert** sets the minimum below which the product counts as
  running low.
- **Print label**, below the page's content, prints the product's name and its
  code as a barcode (chapter 5); it shows once the product has a code or a SKU.
- **Delete** asks for a reason and archives the record; it can be restored from
  **Archived**. Deleting needs the permission to delete products, which the
  built-in **Administrator** role has.

### 3.4 Taking things out

The **Remove from stock** dialog (**Remove 1 pcs.** on a product's card or
page, and **−** on a scanned product) asks how much and why:

- **Consumed** and **Other** count as consumed.
- **Disposed**, **Damaged** and **Expired** are booked as disposals: the reports count them as waste, not as use.

**Delete** asks why too, and the reports count the answer: **Consumed** as use,
**Expired** and **Damaged** as waste, and **Lost**, **No longer in use**,
**Test / erroneous data** and **Other** as neither. Deletions made earlier count
by the reason they were given; a record you restore stops counting. Stock takes
and other corrections of a quantity are neither.

When a record reaches zero it leaves the list — it moves to one of the locations
Inventari keeps for itself (chapter 2). It reads **Out of stock** when it was
sold or used, and **Inventory loss** when it was thrown away. **Show out of
stock** brings such records back into view; on their page, **Bring back**
returns one to the location it was emptied from, and **Move** puts it
anywhere else.

### 3.5 Expiry and low stock

- A product is **expired** from the day after its expiry date, and **expiring
  soon** from 7 days before it. Days are counted in the organization's time
  zone.
- It is **running low** when its total across all real locations is at or
  below the minimum set with **Set stock alert**.
- **Inventory → Overview** shows them on a computer in a **Needs attention**
  strip of four figures: the total, expired, expiring soon and low on stock. The first three
  count records, the last counts products, and one can fall under more than
  one. When Shopping Lists is on and something is low, **Review what to
  reorder** opens the proposals to review; tick what to add to your shopping
  list.
- On a phone, **Overview** opens with the products added last, ten to a page,
  under a small **Needs attention** card. Tiles above them switch the list to
  your locations, the last moves or the shopping list, where **Review what to
  reorder** stands too; a tile shows only what your organization has and your
  role may read.

Expiry and low stock are shown on screen and in **Statistics**; they do not
raise notifications in the bell.

**How long a product keeps.** A product's **Edit product** form has a
**Shelf life** section with three numbers of days, each optional: **Keeps for**
(sealed), **After opening** and **Frozen**. Each one fills in a date where you
date the goods, and every such date stays yours to change.

The section is there when the form asks for an expiry date. That takes a food
category, or a category of your own in an organization not set up for
equipment and a warehouse; a location that lists the fields it tracks decides
by whether the expiry date is on that list. A product with no category has the
section, and so does one that already has one of the three numbers, so that
you can correct it.

- **Adding.** The product form fills in the expiry date as soon as it
  recognises the product — today plus *Keeps for* — unless you have already
  typed a date or a photo read one off the pack.
- **Receiving.** A delivery line that names no date takes the day the goods
  arrive plus *Keeps for*; the document shows that date on the line. A line
  naming a batch you already have keeps the batch's date.
- **Opening.** **Use partially** opens with the use-by date filled in from
  *After opening*; clear it and the pack has none. A pack opened while you
  cook gets the same date.
- **Freezing.** Setting a freeze date fills in the expiry date from that day
  plus *Frozen*, and **Move** into a location whose type is a freezer offers
  a new expiry date the same way; empty the field and the record keeps its
  date.

A product without a number gets no date from it. Production uses *Keeps for*
too (chapter 12.3), and a move from Grocy brings all three numbers.

Wherever stock is taken — cooking, a batch, a delivery — an opened
pack goes before a sealed one, then the order the product's stock leaves in
(chapter 6, *Batches*).

### 3.6 Units

Units come in groups — weight, volume, length and counts. Quantities convert
within a group (500 g and 0.5 kg are the same thing) but not across groups:
a pack is not converted to pieces, nor a cup to grams. Counted units (pieces,
packs, bottles…) take whole numbers only, so "0.5 pcs" is refused — except for
a package you opened: what is left of it is a fraction below one, and a stock
take, an internal issue, a transfer and the record's own edit accept that
remainder as it stands. While a record holds stock, its unit cannot be changed
on **Edit**.

---

## 4. Scanning

**Inventory → Scan** on a phone (or **Scan barcode** in search) opens the
camera; on a desktop, **Start Camera**, or type the code under **Or type code
manually**. While the camera runs, **Type a code** takes a label that will not
scan. It reads QR codes, DataMatrix and GS1-128 codes and EAN/UPC barcodes.

| You scan | What happens |
|---|---|
| A location code (`A-01-02`, or `LOC-…` at home) | A sheet with the location's path and everything stored there, shelves below it included, with quantities, batch and use-by date. **Use as scan context** makes the products you add next go to that location (**Clear the location** forgets it); **Open location**, **Start a stock take** (counts this location and the ones below it) and **Move this location** continue from there. The same sheet opens from the Warehouse scan page. |
| A free label (`STM-…`) | A new product form opens, bound to that label — or **Attach to an existing product** to bind it to a product you already have. |
| A label already on a product | The product's card (3.2). |
| A label of a deleted product | Its archive record, with **Reuse label**. |
| A document number | The document (with Warehouse on). |
| A barcode you have in stock | *In Stock*: every location with **+** and **−**, in the order to use them, **Remove 1 pcs.** (in the product's unit; **Remove 1 pcs. (opened first)** when it takes from an opened pack), **Add to location** (in a *Food & Home* organization **Add more**, which asks for the amount, the best-before date and the price alone), **Add to shopping list** (with Shopping Lists on) and **View all details**. |
| A barcode you have had before, now at zero | The product as **Out of stock**, with **Add to location**. A new product form, filled in from it, only when every record of the product has been deleted. |
| An unknown barcode | A new product form, filled in from Open Food Facts when that database is installed. |

**A supplier's GS1 code** (a GS1 DataMatrix, a GS1-128 or a GS1 Digital Link)
says more than the product. When it holds a batch number and an expiry or
best-before date, the *In Stock* sheet names them under **Scanned pack**, and
the product form starts with both filled in; check them against the pack and
change what is wrong before you save. While the form is open, scanning the next
pack of the same product replaces the batch and the date with its own, and
scanning another product starts a new form. A batch you already have with
another date is asked about: **Which expiry date is right?** The code on a
carton is not a product's barcode, so it opens no form.

On the *In Stock* sheet, **−** and **Remove 1 pcs.** open the **Remove from
stock** dialog (3.4), which names the location, batch and date it takes from
and asks how much and why before anything leaves. Reserved stock is not
offered. **−** takes from the record in its row; the button below takes from
the first row with something free: an opened pack comes first, then the
earliest date, and the oldest record settles a tie. For a product counted in
grams, millilitres or milligrams the button names no amount.

**A USB or Bluetooth barcode scanner** is supported without any setup, as long
as it acts as a keyboard — most do, and so do the scanning keyboards on Android
phones. The phone's camera has been tried on these screens with a real phone; a
hardware scanner has not yet been tried with real hardware. These screens
listen for it — on a tablet or a computer they also say *A barcode scanner can
be used on this screen*, on a phone they do not: **Inventory → Scan** (while
its camera runs, the line shows only after **Type a code**), **Warehouse → Scan
document** (the phone's middle tab, **Document**; on a desktop it opens from
**Start** — **Scan a code** — and from inside an action), the **Scan picking**
and **Scan receiving** sheets of a document, and the **Documents** list, where
the code becomes the search. The code is taken wherever the cursor is, except
inside another field you are typing in. A scanner has to end each code with
Enter or Tab, which is how they come set up; prefixes and other endings cannot
be set yet.

---

## 5. Labels

**Inventory → Labels** keeps a pool of printed QR codes that you stick on
things before or after they go into Inventari.

![The label pool: twelve printed QR labels, six of them already on equipment in use — a Dell desktop, a Cisco access point, an APC UPS, a Dell server, a Dell laptop and a Cisco switch — and six printed and still free for products](images/labels.webp)

- **Generate Labels**: how many (up to 500), a prefix of up to five letters or
  digits (`STM` unless you change it, giving codes such as `STM-4F2A`), and an
  internal description.
- Statuses: **New** — never printed or used; **Printed**; **In use** — assigned to
  a product; **Archived** — its product was deleted.
- **Printing.** Select labels and press **Print Preview**. Choose a size (a
  preset or your own in millimetres), copies per label and what the label
  shows, then **Download N labels**. The download is an image you print from
  your computer; downloading marks the
  labels **Printed**. For 24 mm tape, **Tape** is 50×18 with a description and
  **Tape without description** is 20×18, for the code alone. The browser
  remembers the size you chose last.
- **Printing straight to a printer** is done by the separate
  [print agent](../print-agent/README.md), which runs next to the printer and
  drives a Brother P710BT, a CUPS queue or any command.
- **Putting a label on a product.** Scan a free label: the new product form
  opens and the saved product is bound to that label. For a product you have
  already entered, press **Attach to an existing product** on that form, search
  for the product and pick it; or open the product's page and press **Attach a
  label**, then choose a free label from the pool (or make a new one). A product
  that already has a label keeps it and does not offer either door.
- **On a phone** a tap on a label opens its preview, and **⋯** there frees or
  deletes it. To print or delete several, press **⋯** beside the title and
  **Select labels**.

Shelf labels with a Code 128 barcode, for a business warehouse, are printed
from the Warehouse module (chapter 2, *Location codes*).

On the public demo, **Label sheet** in the banner above every screen opens
one sheet with that copy's shelf and product codes to print and scan with a
phone — receive goods, put them away and pick them again — before you set up
a warehouse of your own.

### Product labels

A pool label carries a QR that points at a record. A **product label** carries
the product's own code as a barcode — the code a receiving or picking scan
finds the product by — with the product's name above it and, when the record
has them, its batch and expiry date below.

- **A product without a code.** Open its form (**Edit** on the product's page,
  or **Add product**) and press **Generate code** beside the empty **Product
  code** field. It fills in an internal EAN-13 starting with `20`, the GS1
  range a company may use for its own goods; no two products in the
  organization get the same one, and a code a product already has is skipped.
  It is the organization's own internal code, which cannot be mistaken for a
  manufacturer's, and it is valid only inside the organization: goods sold on
  through other businesses' tills need a GTIN from GS1.
  **Save changes** keeps it. A product that already has a code does not offer
  the button: changing the code would orphan the labels already on the shelf.
- **One product.** On a product's page, **Print label** (shown once the
  product has a code or a SKU). Choose a size (*Standard* 50×24; *Tape*, 18 mm
  high and as wide as the code needs, for 24 mm tape; *Large* 62×29; or your
  own in millimetres), copies, and whether to print the batch and expiry date.
  The preview is the file; **Download 1 label** (or **Download N labels**)
  gives the image to print, and **Send to printer** goes to the print agent
  when one is connected.
- **Several products.** Tick them in **Inventory → Products** and press
  **Print labels** in the selection bar. Products without a code are left out,
  and the window says how many and names them.
- **What the barcode is.** A valid 13-digit EAN is printed as EAN-13, which
  every scanner reads; any other code, a SKU included, as Code 128. Scanning
  the printed label in a picking or receiving session finds the product the
  same way scanning the maker's barcode does.
- **A long code needs a wide label.** The bars are printed whole or not at
  all: a code too long for the chosen width (a long alphanumeric code on a
  50 mm label, say) is refused with the width it needs, rather than printed
  with its end cut off where no scanner can read it. A label too short
  for its name, bars and text is refused the same way: choose a taller one.

---

## 6. Stock levels, batches and movements

These screens exist only when a module that moves stock is on — **Warehouse**,
**Purchase Orders**, **Production** or **Stock Takes**. Without one of them,
the product list is the whole record of your stock, and the **Stock** and
**Movements** tabs are not shown.

### Stock levels

**Inventory → Stock** shows, for each location and product: **On hand**,
**Reserved** (held for confirmed outgoing documents, chapter 10) and
**Available** — what is left for new orders. Filter by location, include
locations at zero, or search. The list also holds what belongs to a module,
such as equipment; while the product and location lists leave that out (chapter
2), a line above the list says so.

### Batches

**Batches** on the Stock page lists every batch received under a batch or
serial number. A batch is **Active**, **Quarantined**, **Held**, **Expired** or
**Recalled**; changing that needs a reason. Only active batches within their
expiry date are ever picked for an outgoing document. A **Scrap** document is
the exception: it is how expired and held batches are written off. A batch's
page shows where it is, everything that happened to it, and every decision
about its state.

**Trace for a recall** on the batch's page answers what a recall asks: under
**Came in**, the receipts that brought the batch in, and under **Went out**,
the deliveries and batches that sent it out — each with its document,
partner and address, date and quantity. Moves between your own locations are
left out. Where it went into something made in Production, the trace goes on to the
goods made, and their own deliveries follow below. **Export** downloads the
same trace as a spreadsheet to hand to an inspector.

Which batch leaves first is set on the product, under **Which stock leaves
first** in its **Edit product** form: **FIFO** sends out what came in first,
**FEFO** what expires first, whenever it came in. Either way an opened pack
leaves before a sealed one. A product with neither set goes FIFO; its page shows the order under **Issue order**. A category's
**Issue order for new products** (**Inventory → Categories**, in the category's
form) is the order a product created in that category starts with; changing
it later leaves existing products as they are.

### Stock on a date

**Stock on a date** answers "what did we have on the 31st?": pick **As of** and
optionally a location, then **Export** or **Print**. Values appear where the
cost history reaches back that far, and for the whole stock only: a location
narrows the quantities without valuing that place on its own. A day ends at
midnight in the organization's time zone, not the one of the computer you read
it on, so the screen, its exports and the closing of **Value movement** for the
same day always agree. One known limit: the quantity counts a movement on the
day it was posted and the value on the date of its document, so a receipt
posted today with an earlier date adds to that day's value but not to its
quantity.

### Movements

**Inventory → Movements** is the journal of everything that came in
(**Received**), went out (**Issued**) or moved between your own locations
(**Moved**). Each line names the product, quantity, from and to, batch, who did
it, and its source — a document, a hand entry (**By hand**), a correction
(**Correction**), a stock take, a batch — with a link back to it. A quantity
corrected in a product's edit form is a correction, not a receipt, signed with
a plus or a minus, and a removal taken by hand says whether the stock was used,
thrown away or removed for another reason. Filter by direction, location or
dates (opened from a product's page, the journal is narrowed to that product),
and **Export** the result.

---

## 7. Stock takes

**Inventory → Stock Takes → New stock take** counts one location together with
everything under it. Options:

- **Blind mode** hides the expected quantities from the person counting.
- **Tolerance** — the difference, as a percentage of the expected quantity,
  that is accepted without questions.
- **Require full count** (on by default) — the count cannot be completed until
  every line is counted.

Only one count can run on a part of the tree at a time.

**Counting.** Scan each piece: a code read by a USB or Bluetooth scanner, read
by the camera (**Scan with camera**) or typed into the search box and confirmed
with Enter counts one more of that item and saves it at once. When the code
fits several items of the count — the same product on two shelves or in two
batches — a short list asks which one you are holding. A code that matches
nothing stays in the search box, whose results list the items of this count
first and the rest of the organization below. You can also set the counted
quantity with **+** and **−** and save each card, and add a note when needed.
**Add new product** and **Add as surplus** take products found on the shelf that
the system did not expect; scanning such a product adds it as a surplus too.
A product the system keeps somewhere else can be picked from the lower group of
the search results: it is counted here, and the stock at its other place stays
as it is. A unit with a serial number, an asset and goods with no product card
have to be moved here first. A find on a shelf with no record of those goods
opens an empty one; if the count is cancelled, deleted or ends with nothing on
it, that record goes to the archive.
When a count differs, **Why does this differ?** records the reason — damaged,
past its date, lost or taken, found in another place, counted in the wrong
unit, and so on. A reason is required when a difference exceeds the tolerance.

**Counting by location.** A count over a rack or a whole warehouse is easiest
done shelf by shelf. Scan the label of a shelf — its own code or a location
label printed for it — and the screen says which shelf you are counting and
lists only what was expected there. Everything you scan next is counted on that
shelf: a product with a line on the shelf is counted on it without asking which
line you meant, and goods the count expected on another shelf are recorded as
found on this one. Completing the count then shows them as a surplus on the
shelf where you found them and, once the other shelf is counted, a shortage
where they were expected. A unit with its own serial number, an asset, or
goods with no product card, is counted on the shelf you found it on as well:
completing the count moves it there, and the report shows it missing on the
shelf it was expected on and found on yours (*found in another place* is the
reason to pick when one is asked for).
Scanning the next shelf's label moves you on;
**Whole location** goes back to the full list. A label of a location outside
the count is refused, naming the location being counted, and the screen goes
back to the whole location. Without a shelf scan the screen counts as
described above.

**Goods rightly away from the shelf.** A count knows what the books still hold
but is not there, so that it is not written off as a shortage:

- **Picked for a delivery.** What a picking records as taken for a delivery
  that is not completed yet is added to your count by itself, and the line says
  how much and for which document. Count what is on the shelf. All of it is
  added even when that puts the line above the books: you found more than was
  expected, and completing the delivery takes the picked goods off. A unit with
  its own serial number, an asset and an opened package are not taken above the
  books.
- **Reserved by a confirmed delivery, not picked in the app.** Only you know
  whether those goods still stand there. A count below the books on such a line
  says what is reserved and for which documents, and asks **Did you count
  them?** *No, not counted* adds all of them to your count, above the books if
  you also found more than expected; *Yes, I counted them* keeps your number as
  it is, so the rest is a shortage. **Change answer** takes an answer back, and
  a new number asks again. A count that matches the books asks nothing.
- **Equipment that is out** — issued to a person, deployed to a place or lent
  through Rentals. The line says who or where has it. It is not a missing
  piece: you can leave it uncounted, even in a count that requires every line,
  and closing its location leaves it alone. A count of 0 does not write it off
  either. If you find it on the shelf after all, count it; checking it in is
  still done in Equipment or Rentals.

**Closing a location.** When you are done with a shelf, press **Close
location** on the bar that names it. Whatever was expected there and you did
not count is counted as 0: the question before it says how many lines that is
(never what they held, so a blind count stays blind), and the report shows
them as shortages. Equipment that is out is not among them. Where a delivery
reserves goods those lines fall short of, a second question comes before
anything is written: it names the products and asks where the goods are. *Set
aside* keeps them in stock, *Not set aside* leaves them in the shortage. One
answer covers every line named; if it differs between products, press
**Cancel** — the shelf stays open — and count those lines first. A shelf with
no lines, or with every line at 0, is confirmed as counted and empty — the bar
then says who confirmed it, and the report lists every closed location, the
empty ones marked as such, with who closed it and when. A number still waiting
in its box is saved by that press; if it cannot be saved, the shelf stays open.
You can go on counting a closed shelf and close it again. Lines on shelves
nobody closed are left as before: they stay uncounted, so a count that
requires every line refuses to complete over them.

**Completing.** **Complete stock take** sets each counted line to the number
you counted, records the reason in its history, and writes every difference
the count found as one **Adjustment** document in the register (10.1) when the
Warehouse module is on; lines you did not count are left alone. With no line on
the list it asks whether there is really nothing in the location. It refuses when:

- the inventory period is closed (chapter 10),
- stock changed while you were counting, or the goods were moved to another
  place — those lines go back to be counted again,
- a line has goods counted, but its record now stands outside the counted
  places — count the line as 0, or move the record back first,
- a line is counted below the books while a delivery reserves goods there, and
  nobody has said whether they were counted — the message names those lines,
- a difference over the tolerance has no reason, or has not been accepted by
  someone allowed to approve stock takes (the built-in Manager and
  Administrator roles),
- a count is more than five times what the system holds, until someone allowed to
  approve stock takes accepts it. A line the system holds nothing of is not
  measured against this rule, since five times nothing is no limit; when the
  count has a tolerance, any number counted on such a line is a difference
  over it, and waits for a reason and an approval as above.

**Cancel** throws the count away without touching stock. The **report** shows
perfect matches, differences within tolerance, overstock, understock and lines
not counted, and exports to CSV.

![The report of the stock take "Dry Goods count": five items matched, one over and two under, each difference with its reason — damaged, an earlier count was wrong, found in another place](images/stock-take-report.webp)

---

## 8. The kitchen: recipes, meal plans and shopping lists

### 8.1 Recipes

**Recipes** lists your recipes with the tabs **All**, **I can cook** and
**Favorites**. The *I can cook* tab has two chips: **I can cook** — everything
needed is on the shelf — and **Nearly there** — at least half of it is.

![The recipe list, nine recipes: the first three with their photographs, servings, cooking time and how many of their ingredients are on the shelf](images/recipes.webp)

- **New recipe**: name, description, ingredients (quantity, unit, optional,
  calories, allergens), instructions, photo, servings, preparation time, tags.
- **Import recipe**, **Import from URL**, reads a recipe from a web page. It
  needs an AI connection for *Read a recipe from text* (chapter 14), goes
  through an outside reading service, and counts against the organization's
  shared monthly AI request budget — the same one the connection test draws on.
  There is no separate import ceiling, and none at all unless an administrator
  sets one. **Import from JSON** takes Inventari's own recipe format. Both end
  in a review step before **Save recipe**, where a line whose unit the import
  could not read is marked and has to be given a unit before it can be saved.
  From a web page, the import asks the AI to write the title, the instructions
  and the ingredient names in the language of your interface, to convert
  measures such as cups to metric units, and to match the ingredients to your
  products. Check all of it in the review step: names, amounts, units and
  matched products can be corrected there.
- **Tags**, **New collection** and **Select recipes** organize them; a recipe
  card can be dragged onto a collection.

### 8.2 A recipe's page

Each ingredient is one line: a mark for whether you have it, the amount the way
the recipe writes it, and the name. The line above the ingredients says how many
you have and how many to check. The servings control rescales the view,
nutrition and cost without changing the recipe.

Tap an ingredient for the rest; on a wide screen they open beside its line, over
the instructions. Its details say how it stands — **Available**,
**Similar**, **Not enough**, **Missing**, **Unknown**, or **Cannot be compared**
(the shelf counts the ingredient in another measure, so no comparison is made) —
which product you have, how much, on which shelf and until when, with a warning
when the pack due first is within 30 days of its date and a later-dated one is
in stock too. An amount given in cups or spoons also shows what it counts as in
stock. The buttons under it are described below.

**Substitutes.** When an ingredient is missing, its details let you **Name a
substitute**: any product that can stand in for it. Inventari remembers the pair
for every recipe, and it works the other way round too where the ingredient is
linked to a product. It proposes only what somebody has named. A line with one
at home says *has a substitute*, and the line above the ingredients counts such
lines.

- **Use**, beside a substitute you have at home, counts the line as at home. The
  line then shows the substitute, *instead of* the ingredient, and taking from
  stock takes the substitute. A meal plan's shopping list counts it too.
  **Undo**, in the same details, puts the ingredient back. The choice ends once
  the recipe is cooked, and the recipe itself never changes.
- **Buy**, beside a substitute you do not have, puts that one on the shopping
  list in place of the ingredient.
- **Remove**, the bin beside either, forgets a substitute named by mistake. No
  recipe proposes it or counts it from then on; the product itself stays. To
  remove one a line is using, **Undo** it first.

Amounts are taken one for one — 400 ml of one for 400 ml of the other. Where the
two measures cannot be compared, the line says so.

The page reads like a cookbook. A heading in the instructions that carries the
name of an ingredient group (letter case aside) puts the steps under it beside
that group's ingredients, or under them on a phone. Without such a heading, all
the ingredients stand together, beside the whole instructions.

![Shakshuka: its photograph, an estimated cost of $11.06, two servings in 25 minutes and eggs as its allergen; each ingredient with the shelf it is on — the eggs in Fridge A, the tomatoes and the olive oil on Shelf A — the onion missing, and a button that puts what is missing on the shopping list](images/recipe.webp)

- **Link to product** (**Choose another product** once there is one), in an
  ingredient's details, tells Inventari which product an ingredient is. Stock
  checks and taking from stock work only for linked ingredients (or ones whose
  name matches a product). Cost comes from those products too; an ingredient
  that gets no cost from a product is costed by the **Price** typed on it.
- **Always at home**, in the same details, marks something you never want on a
  meal-plan shopping list.
- **Add to shopping list**, in the same details, adds that one ingredient, also
  when its amount cannot be compared with the shelf's. On an ingredient you
  lack, the button names it: **Add eggs to shopping**.
- **Record the weight or volume per piece** opens the product, so that pieces on
  the shelf can be compared with the grams or millilitres a recipe asks for.
- **Add missing** (**To shopping list** on a phone) adds the ingredients you
  lack, in the quantity you are short of — what the recipe asks for less what
  the shelf holds — to your newest open shopping list (or to a new list called
  *Shopping list*). With several open lists, **Add to list** by the button
  (above the ingredients on a phone) picks another, and this browser remembers
  the choice for the next recipe.
  Ingredients marked *Always at Home* are left out. One already on the list is
  updated to what the recipe is short of now: pressed again at more servings,
  or with less left on the shelf, the line grows; pressed again at fewer
  servings, or with more on the shelf, it shrinks and leaves the list when
  nothing is short for it — unless nothing at all is missing: then the button
  is disabled and the list keeps the line. Pressed again at the same need it
  stays as it is, and the notice says how many lines were added, changed or
  removed. (Goods found by name count towards an ingredient as linked ones do:
  only what is short is bought.)
- **Take from stock** walks you through the ingredients; scan a barcode or tap
  one. At the bottom of a phone screen the buttons have shorter names, such as
  **Cook** for **Cook step by step**. **Each pick takes the stock off the shelf at once**, suggesting an
  opened pack first, then the batch that expires first; when a sealed pack
  expires before the open one, both are listed and you choose. **Undo** puts one pick back, **Cancel picking**
  puts them all back, and **Finish picking** finishes.
  The recipe's amount is a proposal: the pencil on a line, **Take another
  amount**, takes more, less or a part of it, and your stock moves by what you
  type. The line then counts as done, unless the pack held less than you asked
  for; the rest can come off the next one.
- **Cook step by step** shows the instructions one step at a time, with timers,
  and at the end asks *Take the ingredients off your stock?*. A yes takes the
  whole amount of each linked ingredient, from as many packs as it needs, in the
  order **Take from stock** suggests. Where an ingredient was not taken in full,
  one message names each such ingredient and why, such as what was taken and how
  much is missing; the cooking is recorded either way.
- **Put leftovers away** puts what nobody ate into stock. It is offered at the
  end of cooking step by step, and later on each entry of **Cooking history**.
  The dish goes in as the product that carries the recipe's name, added if there
  is none; **Clear** lets you pick another, and the recipe remembers it. Say how
  many portions are left and where they go, a freezer included. A product
  counted by weight or volume also asks how much that is. The use-by date comes
  from the product's *Keeps for*, or *Frozen* in a freezer (chapter 3.5), and
  you can type another. The leftovers are valued at their share of what the
  ingredients cost: two of four portions carry half. Once leftovers from a
  cook are in stock, that cook can no longer be cancelled.
- **Cook a batch for stock** (in the **⋯** menu, with Production on) prepares
  a batch that makes a stocked product; **Plan the batch** writes it down as
  **Planned**
  (chapter 12). An ingredient that names no product is listed before the batch
  is planned, so you can link it then (chapter 12.1, *Missing ingredients*).
- **Add to meal plan** puts the recipe on a day of a plan.

Further down: **Nutrition** per serving, **Estimated cost** from what the
products cost you or the prices typed on ingredients, and **Cooking history**.

> **Allergens and nutrition are an aid, not a guarantee.** A recipe's allergens
> are suggested from its ingredient names and may be incomplete — "no allergens
> marked" does not mean "contains none", and the printed recipe says so too.
> Nutrition is an estimate summed from the ingredients, using product labels,
> Open Food Facts (a community database) or generic values. Check both against
> the label of each product used. Whoever enters the data and serves or sells
> the food is responsible for it; Inventari gives no dietary or medical advice.

![A chicken curry recipe on a phone: its photograph, estimated cost of $11.59, four servings in 40 minutes and the note that no allergens are marked, and the first ingredient — 600 g of chicken breast fillet on its shelf in Fridge A](images/mobile-recipe.webp)

### 8.3 Meal planner

**Recipes → Meal Planner → New Plan**: a name, start and end dates, the meal
slots you use (breakfast, lunch, dinner, snack) and servings per meal.

![This week's meal plan: breakfast and dinner over seven days, the meal still to cook, from today on, marked Cook Now, and under the week each day's carbohydrates, protein, fat and calories for one serving of each planned meal, with a note on the days whose ingredients have nutrition data only in part](images/meal-plan.webp)

- Click an empty slot to fill it with one of three things. A **Recipe**: the
  **Suggested** tab favours recipes you can cook now, that use up what expires
  soon, that you have not cooked lately and that are quick. A **Product** with a
  quantity, such as two yoghurts. Or a **Note** ("Eating out"), which counts in
  neither the shopping list nor the nutrition figures.
- Drag meals between days; on a phone, use **Move** in a meal's menu. **Cook
  Now** starts taking the ingredients from stock for a recipe. **Eaten** takes
  the planned amount of a product out of stock; there is no undo.
- Under the week are each day's calories: one serving of each recipe and the
  whole quantity of each product. Open **Nutrition** for protein, fat and carbs.
- **Copy to another week** makes a new plan with the same meals, shifted.
- **Generate Shopping List** (with Shopping Lists on) collects what the whole
  plan needs, adds only what you are short of, and leaves out anything marked
  *Always at Home*. Meals added to the plan later reach the list only when you
  press **Update list**, which also raises a line the plan now needs more of.

### 8.4 Ingredient data

**Recipes → Ingredient settings** keeps your own nutrition values per 100 g, unit
conversions per ingredient (a cup of flour in grams, say) and the *Always at
Home* list.

### 8.5 Shopping lists

**Shopping Lists → New list**, then **Add** items or take them **From recipes**
— several at once, with the shelf counted once against what they need
together.

- The suggestions of what to buy include what you use up often: a product used
  at least three times in the last 30 days that nothing holds any more. All the
  records of a product count together, and what you threw away does not count.
- Ticking an item marks it **purchased** — it does **not** put anything into
  stock. Bring the shopping in as products (chapter 3) or through a receipt
  (chapter 10).
- **Clear purchased** removes the ticked items.
- **Convert to Purchase Order** (with Purchase Orders on) turns the items that
  are linked to a product into a draft purchase order.

---

## 9. Equipment

**Equipment Tracking** keeps a register of assets — laptops, monitors, phones,
network gear, servers — with who has them, where they are, their warranty and
their book value. The **Rentals** module on top of it books assets ahead (9.6).

![The equipment overview: twelve assets need attention — a return overdue by a day and warranties that have ended — above the totals, 91 assets with six checked out and two in maintenance, and the fleet by category as bars: network devices, laptops, peripherals, servers, monitors and desktop computers, each with its size and, in colour, the share that is checked out, in maintenance or has a warranty ending soon](images/equipment-overview.webp)

### 9.1 The tabs

- **Overview** — assets that need attention, the fleet by category, recent
  check-outs and the fleet's value.
- **Assets** — the register, with **Active** and **Archived** tabs, filters,
  **Import** (CSV or XLSX), **Export** and **Add Asset**. Select several to
  change their
  **Status** or **Location**, **Assign** them, **Return Selected**, **Retire
  Selected**, **Archive Selected** or **Print labels**; on a phone, choose
  **Select** behind the three dots first.
- **My Assets** — what is checked out to you.
- **Inspections** — what is due again and when (9.7).
- **Locations** and **Categories** — where equipment stands, and the kinds of
  equipment, each with its own fields.
- **Templates** — handover and return protocol layouts, and **Equipment Models**
  that pre-fill new assets.
- **Attestations** — asking people to confirm they still have what they hold.
- **Settings** (administrators).

![The asset register sorted by warranty, soonest first, with the Import, Export and Add Asset buttons above it: 91 assets, each with its serial number, location, who holds it, its warranty — expired, expiring or active, with the date — and its status](images/equipment-assets.webp)

### 9.2 Adding an asset

**Add Asset** takes one asset (**Single**) or many at once (**Batch**, with a
list of serial numbers and optional QR labels for each). **Select model**
pre-fills the fields from an equipment model. **Name** and **Location** are
required, and so is **Category** once the organization has categories for
equipment. Serial number, asset tag, manufacturer, model and useful life come
from the category's fields; laptops also ask for RAM, storage
and operating system. **Purchase & Warranty** takes the price, the purchase date
and the warranty end.

### 9.3 An asset's page

Tabs: **Info** (fields, QR label, **Valuation** — straight-line depreciation
over the useful life — and **Attachments** such as invoices and manuals),
**Timeline**, **Assignments** (with the **Protocol** of each handover) and
**Maintenance**.

| Action | What it does |
|---|---|
| **Check Out** | Hands an available asset to a person — from the partner directory, or by name and email — with an expected return date. |
| **Return** | Takes it back (the button is labelled **Return**). **Return Condition** *Damaged* or *Needs Repair* puts the asset into maintenance. |
| **Request Approval** | Shown when the Approvals module holds checkouts of this kind. An approved request covers one checkout, shown as *Approved for the next checkout*. |
| **Change status** | Between **Available** and **Maintenance**; the **Maintenance** tab also has **End maintenance**. Neither is a way out of **Out of Use** (9.7). |
| **Edit asset** | Opens the form that changes the asset's fields. |
| **Retire** | The asset stays in the register but can no longer be checked out. Not while it is checked out. |
| **Archive** | Moves it to **Archived**, from where **Restore** brings it back and, when permanent deletion is allowed in **Settings**, **Delete Permanently** removes it. |

While an asset is checked out it stays in stock: deleting it, using it up,
throwing it away and issuing or writing it off in a warehouse document are
refused until it is returned. A document takes stock in the removal order, so
an older identical unit that is checked out blocks the document even when its
line names a free one; the refusal names the unit the draw would take.

An asset with no stock left — issued out, scrapped, consumed or missing at a
stock count — reads **Gone**, with what happened to it and the document that
did it. It cannot be checked out, booked or put in a kit, and it is left out
of **Available** and of the fleet and its valuation on the **Overview**. Its
history stays on its page, and it comes back when its stock does.

Give a person's **email** when you check something out to them: it is how the
asset appears under their **My Assets** and how an attestation reaches them.

**Maintenance** shows the inspection plans that cover the asset (9.7) and, under
them, one history of inspections and repairs.
**Maintenance → Add Entry** records a repair, cleaning, upgrade or inspection
with its date, cost and technician, and the next scheduled maintenance. A
repair dated today on an available asset offers a box, already ticked, *Also
mark the asset as in maintenance, so it is no longer offered for hand-out*.
No other entry changes the asset's status: use **Change status** when work
starts, and it or **End maintenance** when work finishes. The default date
follows the organization's time zone, as does the service entry created by a
damaged return.

![The maintenance log of a UPS: a battery self-test and runtime check by Northgate IT Distribution, its cost of $120.00 and the next inspection due a year later](images/equipment-maintenance.webp)

### 9.4 Attestations

**New attestation**: a name, a deadline, a reminder a number of days before it,
and a scope — **All checked-out assets**, those of one location (**By
location**) or those of one category (**By category**). **Launch**
sends each person holding assets in scope one email with a link. Without
signing in, they confirm **I have this asset** or **Report Issue** (missing,
damaged, wrong item, other). Someone holding several assets can report one and
confirm the rest in the same visit; the attestation's page names the asset each
report is about. The attestation's page counts confirmed, disputed,
pending and expired answers, lists each response, and has **Send Reminders**
and **Complete**. Assignments without an email are left out.

![An attestation campaign, "Autumn equipment check": six people asked to confirm the equipment they hold — one confirmed, one disputed with the note "The hinge on the lid is cracked and the screen flickers", four still to answer](images/equipment-attestation.webp)

### 9.5 Needs attention

The top of the Overview counts the assets that need attention: **in total**,
then each reason that has any — its return is overdue; its warranty has ended;
its warranty ends within the warning window (30 days by default — the
*Equipment & Warehouse* mode starts at 60 — changed in **Settings**); it is in
maintenance and nobody holds it. An asset with two reasons is counted under
both and once in the total. A retired asset nobody holds is not counted for its
warranty. Each count opens **Assets** narrowed to what it counted; the label
above the list clears the narrowing.

### 9.6 Rentals

With the **Rentals** module (**Settings → Modules**; it needs Equipment
Tracking) an asset is booked for a period, handed out and taken back. The
module opens on **Today** — the loans that are late, what is to be handed out
and taken back today, and what is in service — beside **Requests**, **Calendar**,
**Bookings**, **Kits**, **Service blocks** and **Settings**; **How it works**
explains the steps on the screen. The built-in Manager, Member and
Administrator roles book and hand out; a Viewer reads.

![The Rentals Today tab for 23 December 2026: one thing to hand out, one to take back and one loan late; the late APC Smart-UPS 3000VA with James Walker and its Extend and Take back buttons, an APC reserved for Riverside Primary School to hand out, another due back from Green Garden Foundation, and in service a Cisco Catalyst 9200L until 27 December and a Dell PowerEdge R750 in repair with no return date](images/rentals-today.webp)

- **New booking** asks for the period first: press the pickup day and then the
  return day on the strip, take **1 day**, **Weekend** or **Week**, or give exact
  dates and times under **Other dates**. Below stand the things to take, one tile
  per model and kit with how many are available for that period and, where
  prices are set, what they cost (see **Charging** below); **Add** takes one and
  **−** and **+** count them. A tile with nothing available says from when it is again.
  Search by name, serial number or label, or scan a label, to take one
  particular unit. Beside the things, or as a second step on a phone, stand
  **Who is taking it** — a **Client** or a **Member**; **New client** in the list
  adds one with a name, without the right to add partners — and the bill. A line
  that does not fit says what is in the way and offers fewer units or the nearest
  window of the same length in which enough are free. **Book** saves it; until
  the hand-out, **Cancel booking** frees the window and keeps the booking in
  history.

![The New booking page: pickup Wednesday 30 December and return 1 January over a strip of days with 1 day, Weekend, Week and Other dates; tiles of equipment saying how many are available, the chosen Cisco Meraki MR46 with its price and the quantity stepper at 2; beside them the client Harper Catering, the bill with its total and deposit, the note and the Book button with the amount](images/rentals-new-booking.webp)

![The client field of the new booking page with Harbour Street Deli typed and no client found: the New client button under the search, beside the equipment tiles with one Cisco Meraki MR46 chosen](images/rentals-new-partner.webp)

- **Hand out** takes a scan (barcode, serial number, asset tag or label code)
  or a choice for every unit, and is confirmed only when every line is
  covered. The code has to match whole; one that several units share names none
  of them. A unit that is not free stays in the list with what holds it. Each
  unit is then checked out in the equipment register to the borrower, due on
  the booking's return. A hand-out before the booking starts holds the unit
  from that moment, and is refused if somebody else has it before then. A
  booking whose time is over has to be extended before it is handed out.

A unit is named with its serial number, or else its asset tag or label code.
Units that share a name and have none of the three get **#** and a short code,
the same on every Rentals screen; record a serial number or an asset tag, or
stick a label on them, to know which is which on the shelf.

![The Hand out screen of the Riverside Primary School booking: the banner APC Smart-UPS 3000VA · SN-100083 scanned, the scan field, To hand out · 1 of 1 with the unit marked specific unit · ready, and Confirm the hand-out now enabled](images/rentals-hand-out.webp)

- **Take back** records each unit's condition: **Working** puts the unit back
  into circulation; **Damaged** takes it into repair with no return date, and
  **Needs service** into repair until the date you give. *Needs service* asks
  what happened and until when, and blocks the unit for that time; if a later
  booking would lose its unit, the screen offers another free unit of the
  model, or to end the block before that booking. A unit taken back as damaged
  or needing service goes into maintenance in the equipment register and
  cannot be handed out again until its status is changed there; a damaged unit
  with no date is listed as in service on Today until the register closes the
  repair. The units of a booking are handed out together, and it can come back
  in parts: the return form ticks the units still out, and one you untick stays
  out (**Stays out — not returned now**) while the button returns the rest
  (**Return 2 units**). Returned units are free at once; the ones still out keep
  the booking handed out and late. A unit can also be taken back in the
  equipment register (**Return** on the asset's page, or retiring it): the
  booking records it with the same time and condition, and closes with its last
  unit.

![The booking of James Walker for an APC Smart-UPS 3000VA, 1 day 5 hours late: the Return form with the unit ticked and Working — back in circulation, Damaged — into repair, no date and Needs service — until the date given, a note field and Confirm the return; on the right the borrower, the period 20–22 December, the late loan note and the history from hand-out to booking](images/rentals-booking.webp)

- **Calendar** shows two weeks, grouped by model: reserved, handed-out, late
  and returned time beside service blocks and buffer hours. A booking for a
  model that has no unit picked yet stands in the *any unit* row.

![The Rentals calendar for 21 December 2026 to 3 January 2027, every category: the legend of reserved, handed out, late, returned, service block, maintenance and buffer time; an APC Smart-UPS 3000VA reserved for Riverside Primary School, one handed out to Green Garden Foundation and one late with James Walker, each with its buffer time; then the Cisco Catalyst 9200L with an any unit booking and a unit booking for James Walker and a service block reading returned damaged — display replaced, and the free Cisco Meraki and Dell Latitude units](images/rentals-calendar.webp)

- **Kits** keeps named sets of units and models. **New kit** asks for a **Name**
  and its **Members** — a **Unit**, or a **Model** with a **Quantity**; its
  **Code** is scanned at the hand-out to take the whole set at once. A kit is
  booked as one line; its availability comes from its members, so it is free
  only when every one of them is, and its units can come back all together or
  one at a time.

![The Kits tab with its one kit, Loan kit: its code KIT-661313A3, its two members, both Cisco Catalyst 9200L, the note that the two units are handed out together with one scan, 2 members, and the New kit button](images/rentals-kits.webp)

- **Service blocks** keeps a unit out of bookings for a time you set, and
  **Settings** holds **Buffer time**, which keeps hours free before and after
  every booking of a model or a category.

**A booking's page** shows where the booking stands — **Booking**, **Hand-out**,
**Return**, and with prices **Settlement** — then each thing over the days it is
booked for, with days past the return in red. Below is the list of what the
current stage needs, ending in its one main button, beside the bill and the
history. The marks on the list follow what is recorded: an agreement confirmed,
a payment marked, a deposit taken or given back.

**Charging** is optional: until **Settings → Price list** has a price, bookings
show no money. **Add price** sets, for a model or a category, prices by the
hour, day, further day, week and month, a deposit (an amount per unit or a
percentage of the price) and a late fee per started day. A model's price wins
over its category's. A day runs to the same hour of the next day on the
organization's clock, also over a change of clocks; hourly prices count the
hours that pass.

- A new booking shows its price and keeps the prices it was made with.
  **Change price** on its bill sets another total and asks why.
- The booking's page records by hand that the deposit was taken and given
  back, in whole or in part with a reason, and that the booking is paid. Nothing
  is charged by Inventari. A paid booking whose amount grows is unpaid again.
- A late fee is shown before the return is confirmed. An administrator can
  cancel it with a reason that stays on the booking.
- **Quote** and **Print agreement** give numbered documents. **Send link**
  e-mails the client a page to confirm the agreement or report a problem; it
  needs e-mail to be set up and does not block the hand-out. A confirmed
  agreement keeps the text it was confirmed with.
- **Settings → Agreement terms** holds your own terms, starting from a sample;
  **Add arrangements** on a booking adds points to that agreement alone.
- The hand-out of a priced booking has an optional **Document number**. It
  prints on the agreement and is erased once the booking is returned, paid and
  the deposit given back.

**A page for customers** lets people without an account see what you rent and
ask for it. Nothing is published until you make the link: on **Requests →
Customer page** press **Create a link**, then hand out the address or print its
QR code; **Replace** and **Switch off** stop the old one at once. It needs a
server your customers can reach.

- On the same screen choose which equipment is **on the page** and describe it
  for customers; add a phone number and opening hours, and decide whether prices
  show and delivery is offered. The name, logo and rental terms come from the
  settings. The phone, the hours and the two switches are changed by whoever
  holds the **Manage the customer page** permission: administrators and
  managers, or a role you give it to.
- A customer sees each thing's picture, price, deposit and free days, never who
  has it, what it cost you, serial numbers or internal notes. They put several
  things, the days and their contact details into one request. A request books
  nothing and holds no unit. With prices hidden they ask for a quote.
- **Requests** shows each one with its value and deposit and warns when two ask
  for more on the same days than is free. **Accept** opens the booking form
  filled in, and the request is accepted when you save the booking; **Decline**
  books nothing. The answer goes to the customer by e-mail where the server can
  send it; otherwise you get a message to copy and a button to call.
- The customer follows the request through its own link and can withdraw it,
  which deletes their name and contact at once. A request nobody answers expires
  after its pick-up day, a closed one is deleted after 30 days, and you can
  delete one at any time.
- One phone number or address can have three requests waiting, and the page
  takes a hundred in all.

### 9.7 Inspections

For what comes round again: a boiler service, smoke alarms, the car's roadworthiness
test, a ladder or a fire extinguisher at work.

**Plans → Add plan** asks what it **applies to** — a **Category** or **One
asset** — then the **Plan name**, **How often** in months, the **First due
date**, how many days to **Remind ahead** and **Who usually does it**. A plan
for a category gives every asset in it a due date of its own, assets added to
the category later included. A plan can be edited; an asset's page adds a plan
for that asset alone under **Maintenance**.

**Due** lists one row for each asset and plan, the overdue ones first, with a
search, a category filter and **All**, **Overdue**, **Within 30 days** and
**Later**.

**Record inspection** takes the result (**Passed** or **Failed**), the date, the
cost, who performed it, a note and a file or photo, and shows the next due date
before you save. That date counts from the day of the inspection, not from the
day it was due. Tick several rows to record one visit in one form: each asset
gets its own history entry and its own next due date, and the cost of the whole
visit is split evenly between them. Record one that failed on its own. If some
entries cannot be saved, the form says which and why, and saving again does not
record the others twice.

A **failed** inspection takes the asset **Out of Use**. Until a passing one is
recorded it cannot be checked out or booked, here or in Rentals; it can still
be retired.

The organization's administrators are notified of each date once ahead, by the
plan's days, and once when it is overdue. A date a plan reminds of is not also
announced for the next maintenance of a service entry.

---

## 10. Warehouse

The **Warehouse** module is where goods are received, issued, moved and counted; it writes
each of those as a numbered document in the background. Completing a document is what moves the
stock.

The module opens on **Start**, with **Board**, **History**, **Codes and
labels** and **Configuration** beside it; on a phone the bar is **Start**,
**Document** (it opens *Scan document*) and **History**, with **Codes and labels** and
**Configuration** under **More**. Start is the floor's
front door: four actions — **Receive goods**, **Issue goods**, **Move** and
**Count**. The first three write and post their numbered document in one
press; **Count** walks a location and, once the count is completed, posts what
differed as one document in the register (7, 10.1). Under them sit the day's
work and activity. Sections 10.1 to 10.9 describe the documents,
the office's own draft flow (the **Documents** list, in History) and the
settings behind both; 10.10 walks one order from the delivery that stocked it
to the parcel that leaves, and 10.12 how people outside the warehouse ask it
for goods.

On a phone, **Receive goods**, **Issue goods** and **Move** keep a bar at the
bottom of the screen with **Scan** and **Enter a name**; once something is
listed, it holds **Scan** and the button that finishes. Receiving does not wait
for the supplier and the location: scan or name the goods first — both are
asked for when you press **Receive N lines** to start counting.

![The documents list: two receipts from Highland Roasters and Olivar Groves and five deliveries to cafés, delis and grocers, each with its number, status, date, partner, location, the customer's order or the supplier's invoice or delivery note, its value and its lines; the two orders Priya Nair is picking show her name and their progress](images/documents.webp)

The **To do** region on Start is the floor's work queue: what needs doing,
read from the records that ask for it. That is the confirmed receipts and
dispatches planned for today or earlier, the oldest first; deliveries
expected on an order that has no receipt yet; batches planned for the
day; documents waiting for your approval; backorders; counts that have fallen
due; goods waiting in a receiving area to be put away; and the tasks someone
typed into the **New task** box under the list, with a due date if wanted.
Each task has one button for its next step — **Receive delivery**, **Pick**
and so on — that opens its session in one tap, and a menu to give it to a
person (**Unassigned** until one is chosen, unless somebody is already picking
or receiving it: then it carries their name); **All**, **Mine** and **Overdue**
narrow the list. A task leaves the queue once its source is completed or
cancelled; one typed in leaves when it is ticked off. The Warehouse tile on
the home screen shows how many are waiting. The
document list keeps its type, status and date-range filters in the address of the page, so a
filtered list survives a reload and can be bookmarked or sent to a colleague.

### 10.1 Document types

| Type | Used for | *Poland — warehouse* | *United Kingdom — warehouse* | *Germany — warehouse* | *France — stock documents* | *Spain — stock documents* |
|---|---|---|---|---|---|---|
| **Receipt** | Goods from a supplier | PZ | GRN | WE | BR | AE |
| **Delivery** | Goods to a customer | WZ | DN | WA | BL | AS |
| **Transfer** | Between your own locations | MM | ST | UML | BT | TR |
| **Internal receipt** | Goods made or found in-house | PW | IPR | IE | ERI | EI |
| **Internal issue** | Goods used in-house | RW | IC | IV | SCI | SI |
| **Correction** | Changing the quantities of a completed document | KOR | CORR | KORR | COR | COR |
| **Scrap** | Goods written off | ZL | — | — | — | — |

The last five columns are the short names a preset gives each type. They
appear in document numbers (when the number format uses them) and in the
register. The **New document** menu and the new document's button show both,
such as **Receipt (PZ)**.

An eighth type, **Adjustment**, is not offered under **New document**: a
completed count writes it with the differences it found (chapter 7, while the
Warehouse module is on), and History lists it beside corrections.

### 10.2 Creating a document

**Warehouse → History**, then **New document manually** in the office panel and
the type — or **Documents** in the same panel, where **New document** in the
header does the same. With Sales on, confirming an order writes its delivery for
you (chapter 16).

- **Supplier** on a receipt, **Customer** on a delivery, **Partner** on other
  types that take one (not a transfer). With the Partners module on, a receipt
  and a delivery need one; **Create new supplier** or **Create new customer**
  adds one on the spot.
- **From location** and **To location**, as the type needs them.
- **Scheduled date** — it also decides the month the document belongs to.
- **Reference / related document** — for example the supplier's delivery note —
  and **Notes**.
- Lines: **Add line** or **Scan**, with the product, quantity and unit, and —
  when value tracking is on — the unit price and VAT. **More fields** adds a
  batch number, serial number and expiry date. For a delivery, issue, transfer
  or scrap each line is picked from stock you actually hold.
- **Taking from a whole warehouse or zone.** The source of a delivery, issue or
  transfer can be a location with shelves under it, not only a single shelf.
  The line search and **Scan** then offer the stock of every shelf below it,
  each row naming its shelf. You do not have to know which shelf to take from:
  **Confirm** chooses for each line, in the order the product's removal
  strategy gives it out (earliest expiry first for FEFO, oldest first for
  FIFO), and when the quantity has to come from several shelves the line is
  split into one line per shelf. Each line then shows **Taken from** and its
  shelf, scan picking walks those shelves, and completion takes the goods from
  them. A line that names a batch is taken from that batch only. On a transfer
  each line moves the record it names, from the shelf that record stands on.
  A line written in a unit other than the product's stock unit is not split:
  if no single shelf holds enough, **Confirm** refuses it and says so. To take
  from one particular shelf, choose that shelf as the source.

Saving creates a **Draft**. A draft carries a temporary identifier
(`DRAFT-…`) of its own; it takes its number when you **Confirm** it.

- **Import lines** fills lines from a CSV or XLSX file or pasted text, with a
  column mapping — on a new document as you write it, or on a draft through
  **Edit**. Each row finds its product by barcode, SKU or name. On a delivery,
  issue, transfer or scrap, each line also takes its stock from the source
  location (for a zone, from the shelves below it), in the order the product's removal strategy (FIFO or FEFO) gives
  it out, so the document can be confirmed as imported: choose the source
  location before importing. The import result lists the rows whose product
  has no free stock there; pick those lines from stock by hand, or receive the
  goods first.
- **Opening stock** turns a spreadsheet of what you already have into one draft
  receipt. Nothing reaches stock until you confirm and complete it.

### 10.3 From draft to done

| Status | Meaning |
|---|---|
| **Draft** | Can be edited, cancelled or — until it has a number — deleted. |
| **Waiting for approval** | Waiting for an approver (10.7). An outgoing document already **reserves** its stock here, as it does when confirmed. |
| **Confirmed** | Accepted. Outgoing documents now **reserve** their stock. |
| **Completed** | Executed; the stock has moved. |
| **Cancelled** | Withdrawn; any reservation is released. Kept for the record — it cannot be deleted. |

Most of the floor's work does not walk this path: **Receive goods**, **Issue
goods** and **Move** on Start write, confirm and complete the document
in one press and answer with it finished — or held **Waiting for approval**
when the profile asks for one — and **Finish later** on a receipt saves a
draft to come back to. What follows is that draft's own path, for documents
written from **Documents** or left half done.

On a draft's own page the main button — **Receive stock**, **Issue stock**,
**Write off stock** and their like — confirms and posts it in one go, after
**Post this document?** (or sends it for approval where one is asked for). To
confirm without posting, use **Confirm**: it is under **More actions** there
for a delivery or a document dated in the future, and otherwise on the
**Documents** list.

**Confirm** checks the document — an open period, positive quantities, enough
stock for outgoing lines — and reserves the stock it will take. With a zone as
the source, this is also where each line gets its shelf (10.2). A document an
approver rejects goes back to a draft and lets its shelves go, so the next
**Confirm** chooses again from the stock as it is then. It keeps the number it
was given; if it is no longer wanted, cancel it instead of deleting it.
Cancelling asks for an optional reason, kept in the audit log with who
cancelled it and when.

On a confirmed document, **Receive stock** (receipts), **Write off stock**
(scrap) or **Pick items** (everything else) opens the execution panel. Enter
what was actually received or picked per line: **+1**, **Fill remaining** or
type it. A line that ends short needs a **Discrepancy code** — Shortage,
Damage, Quality hold or Other, and on a receipt also Count variance. A line
that came in above what was expected takes **Surplus from supplier**: in a
receiving session the *Receive more than expected?* question is answered by
**Receive the surplus**, and how far a receipt may go past the expected
quantity is set under **Receiving and scanning** (10.9). The button at the foot
of the panel, named like the one that opened it, then completes the document
and moves the stock; what each code does to it is described under *Reason codes
on a receipt* below. For warehouse work on a phone, **Scan receiving** and
**Scan picking** count lines by scanning instead.

To make sure the right goods are taken from — or put on — the right location,
turn on **Confirm the location by scan** (10.9, **Work on the floor**). Both
scan sessions then expect the location's label first, the location's own code
or a location label, and only then the products standing in it. A product
scanned before its location, or after another location's label, is refused with
the location the line is waiting at, and each line shows **Scan the location
label** (a receiving line may say **Scan the location to confirm**) until its
location is confirmed. A session keeps the setting it started with.

On a transfer the same setting also guards the other end: once the last line is
picked, Scan picking asks for the label of the destination location, showing
where to take the goods, and the session ends only when that label is scanned.
Another location's label is refused with the destination it expects. A transfer
on which nothing was picked has no destination to confirm.

- **Pick path.** When scan picking takes from more than one location, its
  lines come in the order the warehouse is walked. Give each location a
  **Walk order** number — on the location's **Settings** tab under
  **Inventory → Locations** (behind **Set up location**), or in the warehouse's
  **Codes and labels** list: lines are picked from the lowest
  number up, an aisle's number first and then the number of the shelf
  inside it. A location without a number comes after the numbered ones, and
  where nothing is numbered the lines follow the location codes
  alphabetically.
- **Pick list on paper.** Without a scanner, **Print pick list** on a confirmed
  delivery's page — or the printer icon in the corner of a scan-picking
  session — downloads a PDF of the lines in the same walk order, the location
  code first and largest, then quantity, unit and product (with the batch where
  there is one), and a barcode of each delivery's number. A session over
  several deliveries prints them all on one sheet, in the order its screen
  shows. The layout is the **Pick list** template, which can be restyled like
  any other document template.
- **Picking a line without scanning.** **Pick full amount** beside a line asks
  first, saying how many of its pieces were not scanned, and on **Confirm all**
  records the line in full. The picking summary and the document mark those
  pieces **Not scanned**. A line that ends short shows on the summary why, and
  whether the rest goes on a backorder, stays on the order or will not be sent.
- **Skipping a line.** **Skip** puts a line off: nothing is picked from it and
  nothing is written on the document. When the last line is answered, the
  summary lists the skipped ones, each with three answers. A skipped line is not
  picked. Undo the skip to pick it, or say what it becomes when the document is
  completed: **Backorder** records it short under Shortage and creates a
  backorder draft for it; **Not sent** records it under Other and closes the
  gap. The document is not completed while a skipped line is unanswered. If you
  leave the summary after a finished session, the delivery's page offers
  **Answer the skipped lines** in place of **Pick items**.
- **Picking several deliveries at once.** In the **Documents** list (or the
  **To do** region on Start), tick the confirmed deliveries you want to pick
  together and choose **Pick N selected**
  in the bar that appears (the button counts only the confirmed deliveries
  among your ticks). One scan-picking session opens over all of them, in
  pick-path order. Every line shows the number of the delivery it belongs to,
  and a chip per delivery at the top shows how many of its lines are done. A
  delivery is finished as soon as its own lines are answered; a shortage marks
  only that delivery short. At the end the summary lists each delivery with its
  picked, short and skipped lines and a link to open it. **Close** ends the
  session and leaves every delivery confirmed with its goods picked: each one is
  then packed (10.4) and completed with its shipment (10.5) from its own page.
  If a delivery cannot be
  picked — not confirmed, or already in somebody's session — nothing starts and
  the message names it. Ticking a single delivery starts the usual
  one-document session.
- **Lot and expiry while scanning a receipt.** A product that is taken
  by earliest expiry (FEFO) is not received undated: the first scan of its line
  asks for the lot (optional) and the expiry date (required) from the pack, and
  records nothing until you give them. Later scans of the same line do not ask
  again, and a line whose date was already entered on the document is never
  asked.
- **A supplier's GS1 code while receiving.** Scan receiving reads GS1 codes
  (GS1 DataMatrix, GS1-128, GS1 Digital Link). When the code carries a lot or a
  date, each such scan asks you to confirm them, already filled in — for any
  product, not only FEFO ones.
- **Several lots of one product.** Each lot arrives in stock on its own, with
  its own expiry date and quantity.
  - On **Receive goods**, open **Lot and expiry** under the product and press
    **Add another lot**: a row for the next lot appears below, against the same
    order line.
  - On a phone, press **Several lots** on the item's card, give each lot its
    number, expiry date and quantity, and press **Receive**. The quantities add
    up to what arrived on the line, so a short or over delivery is judged on
    the total.
  - A scan that brings another lot or another expiry date than the line holds
    starts a new part of the line; a scan that names neither counts towards the
    lot booked last. When the receipt is posted, the line is written as one
    line per lot.
  - A **Damaged or on hold** quantity cannot be entered on a line in several
    lots, because it would not say which lot it means. Receive the goods and
    put the batch on hold from its page, or enter each lot on a line of its
    own.
- **A lot that comes with another date.** A lot has one expiry date. When a
  delivery states a different one for a lot the product already has, you are
  asked **Which expiry date is right?** with both dates named. The lot carries
  the date you choose once the receipt is posted, and the audit log records
  the choice. Goods coming back as a return are not asked about.

- **Reason codes on a receipt.** The code on a line that ended short says
  why the rest never arrived; a separate **Damaged or on hold** field says how
  much of what *did* arrive is not usable. The two are different answers:
  - **Shortage**, **Count variance**, **Other** — the goods that arrived are
    ordinary stock. Only **Shortage** opens a backorder for the missing part;
    the other codes close the gap.
  - **Damage** and **Quality hold** on a short line — the goods that never
    arrived were refused or are missing for that reason, and the missing part
    is backordered. Nothing that arrived is quarantined, because nothing that
    arrived was declared unfit.
  - **Damaged or on hold** — enter how much of the received quantity is damaged
    or waiting for a quality decision, and choose **Damage** or **Quality
    hold**. That quantity is booked but is *not* available stock: a line with a
    batch or serial number keeps its place and its **batch is quarantined**,
    with the line's reason noted on the batch (so are the other goods of that
    batch); a line without one is received onto the **quarantine location**
    named under **Quarantine location** in the document profile (10.9). Until
    one is named, a receipt that holds goods back cannot be completed. The rest
    of the delivery lands as ordinary stock, and the order counts the whole
    delivery as received: the quarantined part waits for a decision under **To
    do**, not on the order. That part arrived, so it is not asked for again: no
    backorder draft is opened for it, on a receipt from an order or on one
    without. Goods that never arrived remain owed on the original purchase
    order, or on the backorder draft of a receipt without one; the line's
    reason covers only the quarantined part, and the missing goods are named a
    shortage beside it. The same field is in the **Record received quantity**
    window on the floor, where **All received goods are quarantined** fills it
    with the whole count.
  - Nothing in quarantine is picked. A held batch is released under
    **Batches** (*Active*, with a reason); a held quantity without a batch is
    reserved against the receipt, so the stock list shows it under
    **Reserved** and does not count it as available, and any document that
    asks for that stock — an ordinary dispatch included — is refused. Move it
    off the shelf it stands on with a transfer once it is cleared, or scrap
    it: the transfer is the release, and the goods arrive available on the
    shelf it moves them to. The hold belongs to the receipt that placed the
    goods, not to the **Quarantine location** setting, so changing or
    clearing that setting neither releases the goods nor loses the way to
    release them. A release takes only the receipt's own reserved quantity;
    a reservation another confirmed document made on the same shelf stays
    its own.
- **What the stock screens show while a document is under way.** Stock moves
  when a document is **Completed**, and not before; the screens read
  **On hand** from the stock that has moved and **Reserved** from what open
  documents have claimed, so **Available** is the difference. Three states
  are worth knowing, because the goods are in one place and the screens are
  in another:
  - *Picked, not yet completed.* Goods picked for a delivery are off the
    shelf in the building but still on the shelf in the books. **On hand**
    does not change, **Reserved** still holds the delivery's quantity, and
    **Available** is as low as before the pick; the movement and the audit
    log show nothing until **Complete and post stock**. A stock take counted in
    that window does not take those goods for a shortage: it adds what a picking
    recorded to the count by itself, and where nothing was recorded it asks
    whether the reserved goods were counted (chapter 7). On the picking summary
    of one delivery, only **Complete and post stock** completes it: leaving the
    summary, with **Escape** for one, keeps the delivery picked and open. After
    several deliveries picked together, **Close** leaves each of them picked
    and open.
  - *Waiting for approval.* A document **Waiting for approval** has been
    confirmed, so its stock is already **Reserved**. A rejection releases it
    (10.3, *Confirm*); an approval keeps it.
  - *Received, summary not closed.* On a computer or a tablet, scanning the
    last unit of a receipt books nothing, and neither does the receiving
    summary appearing: the stock arrives when you press **Complete and post
    stock** on it. On a phone the stock is booked by itself once the last item
    is confirmed, unless a skipped line still waits for an answer. If you leave
    the summary (**Escape** does), the receipt stays **Confirmed** with every
    line received, its page says *Stock has not changed yet*, and the stock
    list shows none of the goods; finish with **Complete and post stock** on
    that page, or **Complete** on its **To do** row.
- **Backorders.** When a receipt, delivery, transfer or internal receipt is
  completed with a line short under the code **Shortage**, **Damage** or
  **Quality hold**, Inventari creates a new draft of the same type for what
  never came. Goods held back did arrive and are not asked for again. Other
  codes simply close the gap.
- **Corrections.** A completed document has **New correction**: per line, the
  change in quantity and a reason. **Apply correction** confirms and completes
  it at once. Only quantities can be corrected. A transfer's correction is a
  transfer of its own, worked like any other (10.7, **Corrections**).
- **Returns.** A completed receipt, delivery or transfer offers **Create
  return**. A receipt's return is a delivery back to the supplier, taken off
  the shelf the goods were received onto.
- **Delivery costs.** Before a receipt is completed, freight, duty, insurance
  and other costs can be added and split by value, quantity or weight; they
  become part of what the goods cost. A cost that arrives after the receipt is
  posted cannot be added to the goods: the receipt's **Cost variances** section
  records it with a reason (**Record as variance**), and it stays out of every
  stock value.
- **Duplicate** copies a document into a new draft. On a delivery, issue,
  transfer or scrap each line keeps the stock it was picked from; a line whose
  stock has since been deleted is named when the copy is confirmed, so it can
  be picked again. **Download PDF** prints a confirmed or completed one.

When a receipt is completed, each line comes into stock with its own cost —
the unit price plus its share of delivery costs. When goods leave, their value
is taken from the oldest cost first (FIFO).

![Goods receipt IN/2026/001 from Highland Roasters, completed: created at 07:44 and completed at 08:01 by Sam Okafor against the supplier's reference HR-20931; its three coffees, each with its quantity, price, batch and expiry date and the shelf it was put away on, under a summary of lines and quantity done](images/receipt.webp)

### 10.4 Packing

Packing is optional. A delivery or an internal issue that leaves in boxes can
be packed between picking and completion; one that is not packed completes
exactly as before.

When a **Scan picking** session on such a document is finished, its summary
offers **Pack** beside **Complete and post stock**. **Complete and post stock**
completes the document and books its stock; **Pack** leaves it open and
brings you to the **Packing** step on the document's page. The step stays
there, with what is still **To pack**, until the document is completed — so you
can also come back to it later. A session over several documents has no
**Pack**: its **Close** leaves each of them picked and open.

A session over one document ends this way wherever it was started — on the
document's page, from a single tick in a list, or with **Resume** on a list
row. Started from a list, both buttons take you to the document's page:
**Pack** to its **Packing** step, and **Complete and post stock** to the page as it
completes the document with the carrier you typed.

- **Everything in one package** is the common case: one tap puts everything
  picked and not yet packed into a single package (once a package exists the
  button reads **The rest in one package**), and its slip and label are one tap
  each.
- **Add package** opens an empty package. The newest one is the one being
  filled (it says **Filling**); **Fill this one** on another package switches
  to it.
- Fill a package **by scan** — each read of a product's barcode with a
  hardware scanner puts one more of it in — or **by tap**: tap a line under
  **To pack** and say how much goes in; the sheet starts with everything left on
  that line. A scan or a tap with no package yet opens one.
- A package holds only what was picked and is not already in another
  package; each line says how much is left.
- The cross beside a product takes it out of the package. **Remove package**
  puts everything it held back under **To pack**, and the packages after it
  move down a number, so the numbers stay 1, 2, 3.
- **Weight** (kilograms) is optional.
- **Packing slip** downloads the package's slip as a PDF, with the package
  code (the document number and P1, P2, …) as a barcode. **Label** downloads
  the package label, with the same code as text under a QR code that opens the
  delivery, and which package of how many it is.
  **All packing slips** gives one PDF with a sheet per package, and appears once
  a dispatch has more than one package.
- **Complete and post stock** moves the stock. After that the packages are a record
  of what was shipped and nothing in them changes. **Packing** stays on the
  completed document's page, read-only, with each package's slip and label, so
  a slip can be downloaded again later — to check a returned box against it,
  for instance. A dispatch completed without packages shows no **Packing**.

### 10.5 Shipping

A delivery can record who took it away. A **Shipping** box asks for the
**Carrier** and the **Tracking number** where you complete it from the floor:
**Complete and post stock** on the picking summary of one document or under
**Packing**, and **Pick items** in the execution panel.

- Both are optional. Leave them empty when nothing goes with a carrier (your
  own van, a pick-up at the counter), and the document completes as before.
- The carrier is free text. The carriers your organization has used before
  are suggested as you type, the most recent first.
- A tracking number needs its carrier: one typed alone is refused until the
  carrier is filled in.
- The shipment is recorded together with the stock movement, so it exists
  exactly when the goods left.

A completed document that was shipped shows a **Shipment** card: the carrier,
the tracking number, the number of packages, when it was shipped and by whom.
The tracking number opens the carrier's tracking page in a new tab when a link
is known for that carrier. InPost, DHL, DPD, GLS, Poczta Polska, UPS, FedEx and
Hermes are known by themselves; for any other carrier add its link under
**Tracking links** in Configuration (10.9). Without a link the number is shown as
text. DPD has a page per country: an organization in Poland, or with no country
set, gets DPD Poland's, any other gets DPD Germany's. If your DPD parcels are
found elsewhere, add your own **DPD** link there.

The **Document register** (10.8) shows **Carrier** and **Tracking** columns once
anything in the chosen period was shipped. On a phone each shipped row names
the carrier and number under the partner; the clickable link is on the
document's card.

### 10.6 Where received goods go

**Putaway rules** decide which shelf a receipt line lands on: match a product,
a category, a category group or a location type, and list target shelves in
order — goods go to the first one with room (see *Capacity*, chapter 2). A
line's own destination, when you set one, wins over the rules; a draft already
shows where each line will go.

**Receiving in one step or two** (Configuration → *Putaway*) is set for each
top-level location: *Receive and put away in one go* takes each line straight
onto its shelf, while *Receive to a receiving area, put away later* books the
delivery into that warehouse's own receiving area — an ordinary location
inside it, made the first time it is needed — and leaves the putting away as
tasks in **To do**, for somebody else to walk.

**A product's home location** is learned from the floor. When you put goods
away from a receiving area on a location other than the suggested one — or on
any location, for a product that has no suggestion yet — the put-away asks
whether that location is now the product's home. **Yes, make it the home**
writes an ordinary putaway rule for the product (the next delivery is suggested
there, and the rule can be edited under **Putaway rules**); a product that
already had a rule keeps its old locations after the new one, as overflow. *No*
changes nothing, and *Don't ask about this product again* stops the question
for it — **Putaway rules** lists those products at the bottom, each with *Ask
again*. A receiving area, a quarantine location or a location that does not
take stock is never offered as a home; the sheet says why instead. Nothing is
asked when you were forced off the suggestion because it was full or could not
take the goods.

A warehouse that receives in one step has no put-away, so the same question is
asked when the receipt is posted: for each product whose line you put on a
location other than the suggested one (a shelf chosen on the line), one sheet
lists the products, each with *Yes*, *No* and *Don't ask about this product
again*. A line left on the suggestion asks nothing.

The question belongs to warehouses that keep a place per product. In
Configuration → *Putaway*, the checkbox *Each product has its own location in …*
is on by default and appears for every warehouse; switch it off for a warehouse that stores goods wherever there is room
(pallet stores, logistics) and its put-away never asks, leaving the suggestion
to the rules alone.

### 10.7 Approvals

Approval of documents needs the **Approvals** module. The settings split the
work in two: **Warehouse → Configuration → Approvals** says *what* needs
approval — a type you list, or a net value over the threshold — and the
workflow (chapter 13) says *who* approves.

- A document of a listed type, or over the threshold, goes to **Waiting for
  approval** when confirmed. One outside those settings confirms directly,
  even when a workflow exists. Without a workflow, confirming such a document
  is refused until one is created.
- Once a threshold is set, a document with no value counts as over it, so it
  needs approval too.
- If the settings name nothing at all, an active workflow for documents means
  **every** confirmed document needs approval.
- The workflow can name who it applies to (**Who it applies to**): a document
  confirmed by anyone else goes through without approval.

A document waiting for approval cannot be completed until it is approved.
Approvers decide through the **To approve** link on Start, on the document
itself or in **Approvals**. A rejected document goes back to draft with the
reason.

### 10.8 Register, numbering and periods

- **Document register** (**History** → *For the office*) lists every document
  that has a number, grouped by type, partner, location or month, and exports
  to CSV. A confirmed, cancelled or
  otherwise unfinished one is marked with its status and shows no amounts: the
  **Documents** count and the net, tax and gross totals above the list take in
  completed documents only, and the screen says how many listed documents they
  leave out. A draft that has no number yet, and a document that was undone
  together with its reversal, are not listed. Once anything in the period was
  shipped, it also shows the carrier and the tracking number (10.5).
- **Numbering.** The format is built from `{TYPE}` (the short type code —
  `COR` for a correction), `{TYPE_LABEL}` (the label the profile gives the
  type — `KOR` in the Polish preset), `{YEAR}`, `{MONTH}` and `{SEQ:03d}`
  (the sequence, padded), for example `IN/2026/001`. A number is given out
  when the draft is **confirmed**; year and month come from the scheduled date
  the document stands on then, so a draft that was never confirmed uses no
  number. A number is never handed out again: a document an approver
  rejected goes back to draft keeping its number, and that numbered draft
  cannot be deleted — cancel it instead, and the number stays on record as
  cancelled. Each prefix counts on its own: when a format starts writing a
  different code for a type (an organization that numbered scrap documents
  `SCRAP/2026/004` and now numbers `SCR/2026/…`), the new series begins again
  at 001. Numbers already issued are not rewritten, with one exception: a
  rejected draft whose date you move into another numbering period (another
  year, or month, where the format counts by it) is given a new number, and the
  old one is not handed out again. The Configuration screen warns beside the
  number format and labels before a save that would change a prefix and start a
  new series. A label
  left blank writes the type's short code (`IN`, `OUT`, …), which the field's
  hint shows.
- **Periods.** Close a month to freeze it: in a closed month no document can be
  created, edited, confirmed, completed or cancelled, and stock takes cannot be
  completed. A correction is no exception: it is refused when it would be
  created in a closed month, and refused when confirmed or completed there,
  against the day it was written. A month can be reopened; both are recorded
  with who and when. How these records stand up to an audit is set out in 10.11.

![The wholesaler's documents on a phone: each with its number, status, date, partner, location and value, the orders being picked with their progress, above the warehouse's bottom bar of Start, Document, History and More](images/mobile-documents.webp)

### 10.9 Configuration

**Warehouse → Configuration** has eight sections, listed down the left on a
wide screen and across the top on a phone: *Receiving and scanning*,
*Putaway*, *Printouts*, *Numbering and prices*, *Approvals*, *Work on the
floor*, *Tracking links* and *Ready-made setup*. Edits in several sections
wait for one **Save**: change what you need, move between sections, and save
once (the one exception is *Ready-made setup*, below, which saves at once).
Someone without the right to manage the module can read the sections but not
change them. The **Over-receipt tolerance**, the **Over-receipt ceiling** and
the idle-session minutes are shown to administrators only.

- **Receiving and scanning** — the **Over-receipt tolerance**: how far past the
  expected quantity (or past what is left of an order line) a receipt may go
  without the **Receive over tolerance** permission — and the **Over-receipt
  ceiling**, which nobody passes with or without it (0 means no surplus at all;
  left empty, there is no ceiling). The same section holds the **Quarantine
  location**: the location a receipt line coded *Damage* or *Quality hold* is
  received onto when it has no batch to quarantine (10.3). It has to be an
  active location of your own. **Release an idle scanning session after
  (minutes)** sets how long a picking or receiving session nobody has scanned
  in keeps holding its document; after that, what was scanned is kept and
  anyone can continue it or complete the document.
- **Putaway** — receiving in one step or two, for each warehouse (10.6), with
  links to **Putaway rules**, **Occupancy** and **Codes and labels**.
- **Printouts** — the **Print layout** every document without a template of
  its own type prints with, and a link to **Print templates** for your own
  layouts per type.
- **Numbering and prices** — **Value tracking**: prices and tax on document
  lines (no tax, one rate per document or a rate per line), a default rate, the
  currency, and whether every line must have a price. **Tax rates** keep the
  organization's rates (*Add the country's rates* starts the table from the
  standard and reduced rates of the organization's country, where the
  application knows its law), and **Rates by category** names the rate a
  category's goods take. A product names its own rate in its edit form (**Tax
  rate**, saved at once). A new document or purchase-order line takes the
  product's rate, then its category's, then the default; a document with more
  than one rate shows the tax per rate under its totals and in print. Below it,
  **Partner requirements**: whether the partner must have a tax ID. Left
  untouched, the organization's country decides: Poland, France and Spain show
  a warning when it is missing, Germany asks nothing, and only the ticked box
  **Require partner tax ID** refuses the document. A partner marked as a
  private person is never asked ([chapter 13](#13-partners-and-approvals)). The
  closed *Advanced* group holds the number format, its padding and the short
  name of each type (*Advanced: numbering format and document names*).
- **Approvals** — which document types wait for approval and from which value
  ([chapter 13](#13-partners-and-approvals)).
- **Work on the floor** — **Confirm the location by scan**: Scan picking and
  Scan receiving and put-away ask for the location's label before the product (10.3) —
  and the **Picking order**, the walk a picking session takes through the
  locations (10.3, *Pick path*).
- **Tracking links** — your own carriers' tracking pages: the carrier's name
  as you type it at completion, and a web address with `{tracking_number}`
  where the number goes, for example
  `https://example-courier.com/track?number={tracking_number}`. **Add a
  carrier** adds a row and the bin removes one; the list is saved with the
  rest by **Save**. A link of your own wins over the built-in one for the
  same carrier.
- **Ready-made setup** — *Simple*, *Poland — warehouse*, *United Kingdom —
  warehouse*, *Germany — warehouse*, *France — stock documents*, *Spain — stock
  documents* or *Full value tracking*. Picking one asks
  **Apply this preset?** and applies on **Apply**, with an **Undo** offered
  afterwards. It is saved at once, and it replaces document numbering and type
  labels, the default unit and the visible line fields, the print layout,
  value tracking, the tax mode and rate, the currency and whether a partner's
  tax ID is required — unsaved edits to those settings on the page are
  discarded. Approvals, receiving, putaway, floor work and tracking links
  stay as they are.

### 10.10 From pick to parcel

This is the whole path of goods through a small warehouse, one step after
another, with the section that has the details for each. Nothing in it is
compulsory beyond the documents themselves: a warehouse that does not pack or
ship with a carrier skips those steps, and the documents complete as before.

**Before the first order.** Give your locations a **Walk order** (10.3,
*Pick path*), so that a picking list follows the route through the building
rather than the alphabet. Print location labels (chapter 5) if you want the
scan sessions to check the location (**Confirm the location by scan**, 10.9).
The phone's camera works on every screen below except **Packing**, which takes
a hardware scanner or a tap; a USB or Bluetooth scanner that types like a
keyboard is supported without setup (chapter 4).

**1. Receive.** A confirmed receipt planned for today or earlier appears
under **To do** with a **Receive** button. **Scan receiving** counts the goods
in by scanning each pack. A product taken by earliest expiry asks for its lot
and expiry date on the first scan of its line, so it never arrives undated, and
a delivery in several lots keeps each with its own date (10.3, *Several lots of
one product*).
**Record received quantity** records a line that came short. Closing the
summary with **Complete and post stock** books the stock into the location each line is planned for (10.6), each
line at its own cost.

**2. Pick.** Confirmed deliveries planned for today or earlier wait under
**To do** with a **Pick** button. To pick several at once, tick them in the
documents list and choose **Pick N selected**: one walk collects the goods for
all of them, in walk order, and every line names the delivery it belongs to.
After several, **Close** on the summary leaves each of them picked and still
open, ready to pack; after a single one, the summary offers **Pack** beside
**Complete and post stock**, which completes it at once.

![A picking session over two orders on a phone: a progress chip for each — OUT/2026/003 two of four lines picked, OUT/2026/004 two of three — the next line to take, ten packs of Arborio rice from shelf B-01-03, the scan field and the field for the batch code on the label, and the lines already picked with their shelf, batch and expiry date](images/picking-several.webp)

**3. Pack.** A picked delivery shows a **Packing** step on its page (10.4).
**Everything in one package** covers the common case in one tap; otherwise
add packages and fill them by scanning or tapping the lines, and weigh them if
you like. Each package has a code made of the document number and P1, P2, …,
printed as a barcode on its **Packing slip**; its **Label** carries the code as
text under a QR code that opens the delivery.

![The Packing step of delivery OUT/2026/001 to Harbour Street Deli, under a notice that the picking scan is finished and no stock is booked yet: everything picked is packed — the tomatoes and the spaghetti in package P1 weighing 25.8 kg, the olive oil in P2 weighing 5.1 kg — each with its packing slip and label, and below them the Shipping fields filled in with DHL and a tracking number above the Complete and post stock button](images/packing.webp)

**4. Ship.** **Complete and post stock** moves the stock. The **Carrier** and
**Tracking number** typed beside it are saved with the completion (10.5), and
the document then shows a **Shipment** card whose number links to the carrier's
tracking page. The **Document register** lists carrier and tracking number for
the period, and a webhook on the `document.shipped` event can tell another
system that the parcel left (chapter 14).

![Delivery OUT/2026/001 to Harbour Street Deli, completed: created and confirmed by Olivia Bennett at 08:39, completed by Sam Okafor at 10:06, against the customer's order 4471; its Shipment card names DHL as the carrier, a tracking number that links to DHL's tracking page and two packages; its Packing card lists both packages with their contents, weight, packing slip and label; and its three lines — 24 tins of San Marzano peeled tomatoes, 30 packs of spaghetti and 6 bottles of olive oil — each have the shelf they were taken from, their price and their expiry date](images/shipment.webp)

What this path does not do yet: nothing groups deliveries into waves by route
or cut-off time, no carrier is contacted — the label from the carrier and its
tracking updates stay in the carrier's own system — and a customer's return is
a document written against the delivery (10.3, *Returns*) rather than a
process of its own.

### 10.11 Keeping records for an audit

A tax audit, a customs check or an auditor's sample asks the same questions
of any system that holds the records behind the books: can a record be
changed after the fact, how is a mistake put right, who did what, are the
numbers complete, and can the records be handed over. This page answers them
for Inventari so that a business can take it as the core of its own written
procedure description (in Germany, the *Verfahrensdokumentation*) and add
what is specific to it: who holds which role, where the exports are kept, how
long. It describes what the application does; it does not say what a given tax
authority accepts, which is for the business and its adviser to settle.

**What cannot be changed, and from when.**

- A **draft** that carries only its temporary identifier is a plan. It can be
  edited, and deleted — a deletion is written to the audit log with the
  document's identifier. A draft sent back by a rejection already carries its
  number: it can be edited again, but not deleted; cancel it and the number
  stays on record as cancelled.
- From **Confirm** on, a document is a record: its lines, quantities, prices,
  partner and dates can no longer be edited, and it can no longer be deleted.
  A confirmed or waiting document can be **cancelled**; a **completed** one
  cannot, and is put right with a correction (below).
- Three things stay open between Confirm and completion, because the work is
  not finished: on a confirmed receipt the shelf each line will land on can
  still be named or changed, delivery costs can still be added to a confirmed
  receipt, and fields that a module adds to the document stay writable until it
  is completed. And a document that an approver
  **rejects** goes back to a draft (10.7), keeping its number, and can be
  edited again before it is confirmed anew. From **completion** on, nothing of the kind remains: only a
  correction changes the outcome.
- A **cancelled** document keeps its number and stays on record, and the
  document list shows it when filtered by status. Nothing deletes it.
- The partner's name, tax number and address, your own company's name, tax
  number and address, and the names of the locations the document refers to
  are copied onto the document when it is confirmed (the record of a closed
  stock take, which is written as done, takes them at that moment). Editing any of them later
  does not change a document already issued, and a reprint shows the values
  of the day it was confirmed; each line keeps the product name and the price
  it was written with. What a reprint still reads as it is today: the print
  template, the document type's settings (title, which columns show) and your
  logo. A document confirmed before this was recorded prints your company
  details and location names as they are now.
- The **audit log** cannot be edited or deleted by anybody, administrators
  included: the database itself refuses to change or remove a row. No timer
  deletes documents, movements or audit entries. The installation clears its
  own finished bookkeeping on a schedule — old notifications, sent and failed
  mail, published events, and finished background imports and exports. Of the
  rest, two timers delete: the webhook delivery logs, kept 30 days unless the
  **Webhooks** settings name another period, and archived products, once an
  organization has set an archive retention period (none is set by default).
  No screen sets that period: it is the `archive_retention_days` key of the organization's
  settings, written through the API (`PUT /organizations`), and a product
  archived longer than that many days is then deleted for good, through the
  same checks as **Delete permanently**.

**Corrections.** A completed document is corrected with **New correction**
(10.3): a new document with a number of its own (`COR` in the default format),
which names the document it corrects, restates only the lines that change
with a signed quantity, and moves stock by the difference when it is
completed. Only quantities can be corrected, and a correction cannot take
more off a line than is still there. The original stays exactly as it was;
the two are read together. A correction is subject to the same period check
as any document: one cannot be created in a closed month, and one whose month
has closed since it was written cannot be confirmed or completed until the
month is reopened. A correction has no date of its own to change, so the
period that decides is the day it was written.

A **transfer** is corrected by moving the difference, in a new transfer that
names the one it corrects and is confirmed and completed like any other. Fewer
moved than booked go back from the destination to the source; more moved than
booked are taken from the source again, and the correction is refused when the
source does not hold them. Raise some lines and lower others in two separate
corrections. The correcting transfer is not itself corrected, returned or
undone: correct the original again.

**Closing a period.** **Period closure** closes a calendar month
(10.8). In a closed month no document can be created, edited, confirmed,
completed or cancelled — a correction included — and no stock take can be
completed. Closing and
reopening are each recorded with who did it and when, and the change appears
in the audit log. Reopening is allowed because a
real mistake sometimes needs it; the record of it is what makes it safe, so
it is worth deciding who holds the permission that covers both closing and
reopening (**Access & Roles**).

**The audit log.** **Settings → Audit Log** (administrators only) lists who did
what to the organization's records: the person, or the API key — its prefix is
recorded — the time, what was done, to which record, and the values before and
after, with the names of the things referred to as they were called at the time
(a receipt line's destination is kept by identifier only, so it reads as the
location is called today). Documents are logged when they are created (a
correction names the document it corrects) and at confirmation, approval,
completion, cancellation and deletion of a draft, and each package of a
dispatch when it is made, filled or removed; the entry carries the number and,
for a status change, the new status. Changes to products, locations, templates,
users, roles and settings are logged the same way. Two limits are worth
knowing. Where a document's own fields are edited, or a module writes its
fields on a document before completion, the log keeps the names of the fields
that changed, not the old and new values; status changes, line destinations and
the records listed above carry the values. And what a person only looked at is
not recorded, nor is a request that was refused: a script whose API key was
revoked or has expired is told so in the answer to its call. The movement
journal (6, *Movements*) is the second record: every change of stock, with the
document or other source behind it, and who did it.

**Numbering.** A document gets its number when it is confirmed, from a counter
kept for the number's prefix, the format with the sequence left out (10.8).
With the default format, `{TYPE}/{YEAR}/{SEQ:03d}`, that counts per type and
year; a format with `{MONTH}` in it counts per month, and one with neither
counts in one run for the type. Drafts that were never confirmed use no number,
but a number once handed out is not given back: a document rejected by an
approver returns to draft with its number, and that numbered draft cannot be
deleted — cancel it, and the number stays on record as cancelled. A number is
unique within the organization and is never reused. It stays with its document,
except that a rejected draft moved into another numbering period is given a new
one (10.8). A cancelled document keeps its number. The format can be changed
for future documents; earlier ones keep what they were issued under, and a new
prefix starts its own count.

**What can be handed over.**

| The auditor wants | Where it comes from |
|---|---|
| The documents, with totals, partner, status and date | **Document register** and **Export CSV** (10.8): the numbered documents of the chosen period and type with their status, amounts on completed ones; the CSV has no row limit and carries no lines. A cancelled draft that never got a number is not in it: it is on the document list, filtered by status, and in the audit log |
| One document with its lines, as printed | **Download PDF** on the document (see below), or the document's page on screen; several at once through **Print N as one PDF** in the document list |
| Every movement of stock | **Movements → Export** (6): one spreadsheet of up to 50,000 rows (a larger result is refused, not cut short) with date, product, quantity and unit, from and to, batch, source, reason, reference, person, API key and note, for any filter the screen offers; its *Reference* column is the id of the document behind the movement, which joins to the page's link |
| Stock on a given day | **Stock on a date → Export** or **Print** (6). A receipt posted later with an earlier date changes that day's value but not its quantity |
| Who did what | **Settings → Audit Log → Export CSV**: the page of entries the screen shows, under the filters chosen (person, API keys or people, kind of record, dates). It takes one page of 100 entries at a time, so a long range is exported in stretches |
| Read-only access for the auditor | An account whose role grants reading only (the built-in **Viewer**, or your own role with just the read permissions, **Access & Roles**) looks but changes nothing. Check in **Access & Roles** that the role reaches the screens the auditor needs; the audit log is for administrators only |

**Settings → General → Copy of all data** (14) holds documents, lines,
movements and the log together, as JSON lines in one ZIP, for an administrator.
The exports above are the files a person reads. The business should say in its
own description which are produced for an audit, by whom, and where copies are
kept.

**Printouts are not stored.** A PDF is produced from the document's data when
you press **Download PDF**; Inventari does not keep a copy of what was
printed. The partner, your own company details (name, tax number, address),
the names of the shelves the document refers to and the lines are as they
were at confirmation and do not change. But the PDF also reads what is
current when it is made: the print template, the document type's settings
(title, whether prices and tax are shown) and your logo, from **Settings**.
A reprint can therefore differ in layout from the first print without the
document having changed; a document confirmed before the company details
were recorded with it shows them as they are now. A
business that must keep a delivery note or order *as sent* — because the law
treats it as a business letter, or the customer was sent a file — should save
the file at the moment it sends it (or keep the email it went out in) and
keep it with the rest of its records for the period its law requires. The
reasoning behind this is in
[ADR-025](adr/ADR-025-completed-documents-do-not-store-their-pdf.md).

**Keep in the business's own description** what the application cannot know:
who is authorized to confirm, close periods and read the log; how long records
are kept and on what media; the backup and restore routine (see
[DEPLOYMENT.md](../DEPLOYMENT.md)); and how the exports above are taken, dated
and stored when an audit is announced.

### 10.12 Asking for goods

Somebody who does not work in the warehouse can ask it for goods and follow the
request, without being able to issue anything. A request is a draft **Internal
issue** that carries the asker's name.

**Setting it up**

1. The built-in **Manager** and **Member** roles can ask already. For a person
   who should only ask, make a role in **Settings → Access & Roles** → **Create
   role** with **Ask for goods** alone, and give it to them under **Settings →
   General → People**. The module opens for them on **My requests**, and they
   see no documents.
2. To have requests approved before they are issued, switch on **Approvals**,
   list *Internal issue* in **Warehouse → Configuration → Approvals**, and make
   a workflow for documents in **Approvals → Workflows** and switch it on
   (10.7). Without approval, a request waits for a storekeeper.

**One request**

1. The asker opens **Warehouse → My requests** → **Ask for goods**, finds the
   products, each shown with what is on hand, enters the quantities, says what
   it is for and by when, and presses **Send request**. More than is on hand
   can be asked for.
2. The approver finds it under **To approve** and approves it, or rejects it
   with a reason. A request for more than is on hand is not sent for approval;
   it waits for a storekeeper.
3. An approved request is outbound work on Start's **To do** list, whatever day
   it is needed by, and is picked and completed like any internal issue. One
   still waiting is a task there that opens the draft to **Confirm**, or to
   **Send for approval** where approval is on. The document says who it was
   **Asked by** and who completed it.
4. **My requests** shows each request's state — waiting, waiting for approval,
   approved or accepted, being picked, issued, partly issued, rejected with the
   reason, or cancelled — and the asker is notified when it is approved or
   accepted, rejected, cancelled and issued. Where less went out than was asked
   for, the request and the notification say how much was asked for, issued and
   not issued.

A request somebody else made cannot be deleted; cancel it, and they see that it
was cancelled.

---

## 11. Purchase orders

**Purchase Orders → Create order**: the supplier (a draft can do without one),
the scheduled date, currency, notes and lines with quantity, unit, unit price
and VAT.

- **Confirm** needs an active supplier. Depending on the settings, the order
  may first need approval — **Request approval** sends it.
- **Send to supplier** emails the order as PDF to the supplier; **Download PDF**
  saves it.
- **Receiving.** On a confirmed order, **Receive delivery** opens **Receive
  goods** (chapter 10) with the order's lines already loaded: say what arrived
  and press **Receive into stock** — one press posts the receipt and moves the
  stock. A partial delivery is simply one receipt of several; the receipt is
  listed under **Linked receipts** on the order. The order is **Completed**
  when everything has been received.
- **Cancel order** is possible until something has been received. **Close order** ends a
  part-received order when the rest will not come: the receipts already posted stay, the
  remainder is no longer expected, and the audit log records who closed it and what did not
  arrive.

![Purchase order PO/2026/001 to Ortolana Imports, confirmed: the order details and its notes, the status so far, and four lines of pasta, passata, rice and chocolate with their quantity, their unit price with the unit — such as A$3.20 / pcs. — and their net, 10% tax and total in Australian dollars, none received yet](images/purchase-order.webp)

**Supplier prices** keeps each supplier's price per product, with a minimum
quantity and dates of validity, and compares suppliers. Warehouse documents suggest these
prices on their lines.

**Reorder rules** set a minimum and maximum per product and location, and a
preferred supplier. A shelf that only feeds the floor — a reserve rack — is
marked **Reserve location** on the location's **Settings** tab: stock there is
drawn from to fill pick faces and is never replenished from another shelf. When
a pick face falls below its minimum and the product stands on a reserve shelf
of the same warehouse, the alert proposes an internal move first — unreserved
stock of active batches, earliest expiry first, from the reserve shelf holding
the most — and lists it on **To do** and the work board. **Replenish** opens
the transfer with its lines prepared; posting it moves the stock like any other
**Move**, with a shelf scan first where the document profile asks for one.
**Create draft POs** then covers only what neither the reserve nor what is
already on its way — open purchase orders, drafts included — will cover, one
draft order per supplier and currency, for the quantity that brings stock back
to the maximum. The alert shows what stands on draft orders and orders waiting
for approval as unconfirmed, apart from what is already ordered: it does not
arrive until someone confirms the order. For a product you make, unfinished
batches count the same way.
Reserve is counted once: when two pick faces of the same product are short,
they share what the racks hold, so the same carton is never promised to both
and never bought twice. A move that has not posted yet — still waiting for a
signature, or already picked — counts as promised, so the shelf is not asked
for it again. Nothing is ordered automatically.

**Settings** decide when an order needs approval: always, or above a net total.

---

## 12. Production

**Production** turns materials into products and tells you what each batch
cost.

### 12.1 Recipes

**Production → Recipes → New recipe** is a card you write on. Pick the product
it makes, then type the ingredients one line at a time, for example
`allspice 3 g`, and press Enter. The amount may stand before or after the name,
with a decimal comma or point, and the list under the field shows what will be
added before you press. A name that no product has yet is offered as a new
ingredient and created when you save. Press a written line to change it or
remove it. The steps are written the same way, each with optional minutes,
hours or days of work and of waiting.

At the bottom, a product kept by weight takes an optional **Processing loss**;
otherwise the card asks **How many does it make at a time?** **More** holds the
sale price and, once the product is picked, how long it keeps and the allergens
it declares itself.

A name for the recipe is asked for only when the product already has a recipe.
Where a product has several recipes, one is marked **Main**: the first, until
you choose **Make it the main recipe** on another. Once a recipe is saved, its
own page is where you add and change the rest:

- **Ingredients** — **Add ingredient**: the product, how much per batch, the
  unit, and under **More** a **Yield loss %** for what is lost along the way.
- **Method** describes the work, and each step can say how many minutes it
  takes (see *Labour from the process steps* below).
- **More settings** holds **Recipes inside recipes**, which shows a recipe
  nested inside another and lets you move an ingredient under another one —
  useful only when an ingredient has a recipe of its own. There it says how
  much of that ingredient is on the shelf; tick **Always make fresh** on it to
  make it every time instead of using that stock (see 12.2). **Another amount
  than in the recipe** decides what happens when a batch of this recipe is
  finished with other ingredient quantities than the recipe lists: **Allowed**,
  **Allowed after a warning** (the default) or **Refused**.
- **Price of an ingredient with no stock and no quote** — an ingredient made an
  hour ago has no cost yet, so the formula would read as free. On its line,
  **Set price** takes a price per unit. The price belongs to the product, so
  every recipe that uses the ingredient costs it the same, and it is used only
  when there is no stock cost and no supplier price: those answer first, and
  the line says *not used* while they do. Leave the field empty to remove it.
- **Cost** — the materials at what they cost you now, fixed costs per batch
  (packaging, overhead, other), the **Labour from the process steps**, and a
  price to compare with, as set in **Settings**: a **Shop price** (*Savings vs
  shop price*) or your own **Sale price** (*Margin*).
- **History** — the batches made from it.

**Missing ingredients.** A production recipe made from a kitchen recipe cannot
hold an ingredient that names no product, such as *walnuts* typed by name. It
keeps each one under **Missing ingredients**, with its amount. Until answered,
it is neither taken from stock nor costed, the recipe's **Label** tab counts it
as unchecked for allergens, and no ingredient list is printed. **Link to a
product** adds it as an ingredient of the product you pick; the trash button
removes it.

**Labour from the process steps.** Give each process step the minutes it takes, and set
the **Hourly rate for own work** in the Production settings. The recipe's labour is
then its steps' minutes at that rate, shown as its own line beside the fixed
costs and counted in the estimate, the preview and a batch's actual cost. With no
rate set — or a rate of zero — labour costs nothing in the estimates, and the
recipe says how many minutes its steps take and links to the settings. Nobody
clocks hours against a batch: the time is the one written on the step. A **Labor**
fixed-cost line is added on top of the computed labour, so keep only one of the
two or the recipe says the labour may be counted twice.

![The cost of a plum butter recipe: $7.95 a unit against a sale price of $18.00, a margin of $10.05, and each ingredient's share of the cost](images/production-recipe-cost.webp)

### 12.2 Making a batch

Start from a recipe's card with **Produce**, or from **Batches → Start making**
(which uses the product's main recipe). Both open one page that asks one thing
first: where the output is a weight or a volume, how much you have of the main
ingredient (the heaviest line, or the classes together); where it is counted,
how many you are making. **Enter how much should come out instead** asks the
other way round. Under **Weigh out** every ingredient stands with its amount
and a box to tick while you weigh; press an amount to change it to what really
went in. An ingredient the shelf holds too little of is marked and listed under
**Not in stock**, with **Add what you have**, and does not stop you: what is
there is taken and the rest is recorded as missing.

**Starting** is one date: today starts the batch (**Start making**), a later
day plans it (**Plan it**), an earlier day records a start in the past.
**Already made** records a finished batch in one go (**Save as made**); a role
that may not change stock can only plan. **More** holds the rest, filled in
already: where the output goes (asked on the page while no place is known), the
number for the label, notes, the batches the ingredients are taken from,
**Preview cost** and **Sale price**.

Where you start from what you have, the lines begin at one batch of the recipe;
change any to what you used, in any unit that converts to the line's, and enter
0 for one you left out. The output is estimated as you type, **By weight** or
**By the limiting ingredient** (the one there is least of), chosen under
**More**, and the recipe remembers which. What you entered is what leaves
stock, unless you correct it when the batch closes, and coming out above the
estimate is never refused. A closed batch of this kind shows its yield beside
the recipe's, with the loss in percent and in money. The recipe's page lists
what recent such batches gave, and **Use the average** makes that average the
recipe's own yield.

![The list of batches as cards, under the Recipes, Batches, Plan and Settings tabs and with a button that starts a new one: three planned batches of plum butter covered and one partly covered, one batch in progress with $79.47 of ingredients taken so far under the label number DAMSON-A, and one completed batch with 11.4 kg made, its cost of $95.36 and a margin of $109.84](images/production-runs.webp)

**Production → Plan** shows the planned batches of a week or a month by day (a
list by day on a phone). **Move** puts a batch on another day. Each batch says
whether the shelf, and the batches planned before it, cover what it needs —
**Covered**, **Partly covered** or **Short** — and under the calendar one list
adds up everything the batches need: how much is needed, in stock, on order and
still missing. **Order what is missing** raises the purchase orders for it.

![The production plan for December in its Month view, with the Week and Month buttons: one batch of plum butter in progress since the 21st, batches of 8, 12 and 10 kg planned for the 24th, 25th and 26th and marked Covered, and a batch of 12 kg on the 28th marked Partly covered, above the list of what the planned batches need — 13.23 kg of sugar against 10.07 kg in stock, 3.16 kg missing — with the Order what is missing button](images/production-plan.webp)

![The production plan on a phone: today's batch in progress and the plum butter batches of 8, 12 and 10 kg planned for the next three days, each marked Covered and with a Move button, above what the planned batches need, starting with the cinnamon: 0.15 kg needed and 0.39 kg in stock](images/production-plan-phone.webp)

A batch that is planned reads the shelf honestly: the planned batches are
counted one after another, by planned day and then by creation, so two batches
that each fit on the shelf are not both shown as fine. The batch list and a
batch's page say **Covered**, **Partly covered** or **Short** (see 12.5), and
**Enough for it?** on a batch's page says how much would be left of an
ingredient after the batches planned before it. 12.5 describes the screen that
shows all planned batches together.

Recording a planned batch as finished (**Already made** on its page) takes the
materials off the shelves and puts the product into stock at the target
location. A shortage does not stop it, because the batch exists already: what is
there is taken and the rest is recorded as missing. It asks **How much came out**, and the batch is not finished until
you say. Unless the batch was sized by what goes in, a quantity above the plan
is refused when **Allow overproduction** is off in the Production settings.
Under **Ingredients used** every ingredient is filled in with what the batch
takes (for a batch sized by what goes in, what you entered); change a line to
what really went in — 6 kg of tomatoes where the recipe says 5 — and that is
what leaves stock, and what the batches chosen below add up to. A changed line
says by how much. When the recipe warns, the dialog lists every changed line
with its amounts before the batch closes and asks you to tick **Close the batch
with these quantities**; when it refuses, the quantities are shown without a
field. The batch's cost is what those exact materials cost when they came in
(FIFO), plus the fixed costs, and the product enters stock at that cost per
unit. On the finished batch each ingredient's line shows what it used and what
that cost, beside the estimate for what the recipe would have taken for what
came out, so the difference reads as a quantity effect. **Save as made** asks
the same of a batch you record in one go.

An ingredient that has a recipe of its own — the dough in the bread, a sauce in
a dish — is taken from its own stock first, and only what the stock does not
cover is made from its recipe. The preview, the shortage list and the batch
itself all work out the same split, so a batch is not short of flour for dough
that is already on the shelf. Dough on hold is not made again either: the batch
comes up short of it, and the screens say how much is on hold. Tick **Always
make fresh** on the line in **Recipes inside recipes** to make that ingredient
every time.

**Start making** takes the materials off the shelves on the day you named and
leaves the batch **In progress**, on a page of its own that leads with the next
thing to do; the batch shows in To do until it is finished. The steps of the
recipe stand in a line: done ones with their day, today's open with **When**,
an optional **Weight now, if you weigh it** and **Done**, and the next ones
with the day they fall on, counted from what was really done. While a step is
waiting, the page says until when. The last step is weighing or counting what
came out, also for a recipe without steps, and **Finish** in the header opens
it. Beside the steps are the weight that went in and the weight expected, and
the ingredients with their cost. Under **Part already ready? Add it to stock
now — the batch stays open**, **Add a ready part** puts part of the output on the shelf with its own
day and label number (bottling part of a vat).

**Finish batch** takes the quantity the whole batch made, ready parts included,
the day it closed, and under **Ingredients used** what each ingredient really
went in at, starting at what the start took (they are folded under the
quantity): more is taken from stock at the finish, less goes back to the batch
it came from. The batch's cost is what the materials it kept cost plus the
fixed costs, divided by everything that came out; the cost the ready parts did
not carry lands on what is put on the shelf at the finish, or on the ready
parts already on the shelf when they hold the whole output. Ready parts made of
ingredients that were never priced read as not yet valued until the finish,
which puts the batch's cost on them; they are not valued at what older bottles
of the same product cost. A part of the cost whose bottles were sold before the
batch closed has nowhere to go; the batch says under its cost how much of it is
no longer in stock, and closes anyway. What a batch in progress took is still
counted in the stock value, so the warehouse does not look poorer while the
batch matures. **Stop** on a batch in progress gives the materials back to the
batches they came from — unless it has already put ready parts on the shelf, in
which case finish it instead. **Undo finish**, in the ⋯ menu of a finished
batch, gives back what it really took.

**Notes** on a batch can be written while it is in progress and after it closes
— the reading on day two, the jars that did not seal — with **Add a note** on
its page (under **Stock changes, photos and notes** while the batch is under
way). **Edit notes** changes them while the batch is open, and **Change** once
it is closed. Each change is kept in the audit log and moves no stock.

![A batch in progress: 10 kg of plum butter started on 21 December with an ingredient cost of $79.47, the buttons Cancel batch, Finish batch and Duplicate, two of its four steps ticked with the day each was done, the first 4 kg already on a shelf under the label number DAMSON-A, and the damson plums, sugar and cinnamon it took at their FIFO cost](images/production-run-in-progress.webp)

![The same batch in progress in dark mode](images/production-run-in-progress-dark.webp)

![A batch in progress on a phone: the plum butter batch with its cost so far, its label number DAMSON-A and the buttons to finish, cancel or duplicate it](images/production-run-in-progress-phone.webp)

![A finished batch in dark mode: 11.4 kg of plum butter made from a 12 kg plan, a total cost of $95.36 and a margin of $109.84, the buttons Undo finish, Especially good batch, Make again like this and Duplicate, the damson plums, sugar and cinnamon it consumed at their FIFO cost, and the stock moves it made](images/production-run-dark.webp)

The ***result* by month** widget on **Production → Recipes** — named after the result you set in the Production module's settings — adds up, month by month, the
difference between the price you compare with and the real cost of everything
you made.

### 12.3 Batches, dates and labels

Every batch you finish puts what it made into stock under a label number. Type it
in **Number for the label (optional)**, under **More**, when you start or plan the
batch, or leave the field
empty and the batch makes one itself from its day and a counter — `20261115-1`,
then `20261115-2` for the second batch of that product that day. The goods under
that number carry the day the batch was made and an **Expiry date**: the product's
**Keeps for** days — set under **Shelf life** in the product's **Edit product**
form (chapter 3.5) — added to that day. Closing a batch, or saving one as
already made, proposes that date; change it if what you made keeps for less
or longer. The stock the batch puts away carries the same date, so the expiry
lists, To do and the earliest-date-first order treat it like goods you
received.

Before the batch closes, **Ingredient batches** shows, ingredient by
ingredient, the batch it will be taken from, by that ingredient's own removal
order: the oldest received first by default, the earliest expiry date for a
product taken by expiry. Pick another from the list, or **Scan a batch label**
and the batch is chosen for the ingredient it belongs to. The batch then takes
exactly those batches; if one of them no longer has enough, the batch is
refused and says which.

A finished batch's page starts with the result beside the recipe's figures:
how much came out, the weight lost on the way (where what went in and what came
out are weights) and what one unit cost. **How it was made** lists the steps
with the day each was done and how long it took, beside the recipe's time where
the two differ. Beside them on a computer, and below them on a
phone, are the ingredients with their cost, the label's **Number** and **Expiry
date** — **Add a date** gives one to a batch closed without it — and the note
with its photos, where **Add a photo** files a photo or a document under the
batch, up to 10 MB, in the types a product's attachments take.

The header has **Print labels** and **Make again**; the rest is in the ⋯ menu.

- **Print labels** prints the labels — the product, the number in bars, the
  production date and the best-before — on a printer or as a PNG. It starts at
  one label per unit made, or at one label where the output is a weight or a
  volume; the number can be changed.
- **Production record** opens one page with the recipe, the planned and the
  actual quantity, every ingredient with the batches and quantities taken, the
  costs, who planned and who closed the batch, the notes and the files.
  **Print** sends it to A4.
- **Hold** stops the batch from being used — no other batch, pick or dispatch
  takes from it — until **Release**. The reason goes into the batch's history.
  A batch that has added ready parts can have several label numbers, one per
  number its ready parts were put under: the page lists them all, each with a
  button for its own labels, and a hold and a release act on all of them.

While a batch is in progress, what its ready parts put on the shelf has the same
labels, record and hold, and **Photos and files** takes files with **Add a
file**.

![A finished batch: 11.4 kg of plum butter made from a 12 kg plan, a total cost of $95.36 and a margin of $109.84, the buttons Undo finish, Especially good batch, Make again like this and Duplicate, and the label number 20261223-1 with the day it was made, its expiry date and the buttons Print batch labels, Batch record and Hold](images/production-run.webp)

![The Batch labels dialog of the plum butter batch with Ingredients and allergens ticked: the ingredient list and may contain nuts under the name, the label number in bars, the day it was made and the best-before date](images/production-batch-labels.webp)

![The batch record of the plum butter batch PR/2026/0001: the batch, the day it was made, planned and made quantity, each ingredient with the quantity taken and its cost, the costs, who planned and who closed the batch and the notes](images/production-batch-record.webp)

At home the batch speaks of jars: a batch in progress has **Print jar labels**,
and a best-before date. The number is still assigned and printed. Planning or recording a batch does
not ask for it; **Finish batch** and **Add a ready part** have a **Label
number** field that can be left empty.

### 12.4 Ingredients, allergens and nutrition on the label

The card of a food product that goes into a recipe, or is made by one, has an
**On the label** section. A product counts as food here by the rule of the
expiry date (chapter 3.5), and so does everything that goes into food, directly
or through a sub-recipe: flour has the section, and so do the box and the jar a
cake is sold in, while a screw in the recipe of a shelf does not. A product
with no category, or one that goes into a product with no category, has it too,
as does a card that already has a name for the list or an allergen answer. The
section holds:

- **Name in an ingredient list** — what the product is called on a label: a
  legal food name (*Wheat flour* for *Flour T550*), or an INCI name for a
  cosmetic. Left empty, the list uses the product's own name.
- **Contains** (on a made product, **Declared on this product**) and **May
  contain** — the 14 allergens of the EU food regulation. Until someone
  has checked, the card says **Allergens not checked yet** and offers what the
  product's name suggests: **Confirm the suggestion**, **Contains none**, or
  **Choose allergens** to tick them. A suggestion counts for nothing until it
  is confirmed.
- For a made product, **From the main recipe** names that recipe and lists the
  allergens its ingredients bring, each with the ingredient that brings it.

The **Label** tab of a recipe computes the made product's label from it:

- **Ingredients, heaviest first** — each as much as the batch uses, its loss
  included, the allergens in bold; an ingredient that is itself made (the
  dough in a cake) is followed by its own ingredients in brackets. An
  ingredient written in pieces needs the card's weight of one piece to be
  placed; until then it is named and listed last. Ingredients nobody has
  checked for allergens are named too, those whose card has the **On the
  label** section: the screw of a shelf is not. That no card names an allergen
  is said only once every ingredient has been checked; until then, with none
  named, the tab leaves **Contains** out. A missing ingredient (12.1), here or
  in a recipe inside this one, has no card and is always named; the list does
  not hold it.
- **Contains** and **May contain** — every allergen of every level, with the
  ingredients that bring it; one ticked on the made product itself is kept.
- **Nutrition per 100 g** — energy, fat, saturates, carbohydrate, sugars,
  protein and salt, from the figures on the ingredients' cards (the **Food &
  Health Info** section), per 100 g of what one batch yields: give the recipe's
  yield in a weight, or the product's weight per piece. An ingredient without a
  figure is named and the figure shown as not known — never counted as zero.

![The Label tab of the plum butter recipe: the ingredients, heaviest first; no allergen named by an ingredient's card; may contain nuts, declared on the product; and the nutrition declaration per 100 g — 956 kJ / 228 kcal, 0.7 g fat, 57 g carbohydrate, 53.3 g sugars, 1.6 g protein](images/production-bom-label.webp)

Every part is computed, and the screens say it is yours to check before it
goes on a package. On the label sheet of a made product, or of its batch, tick
**Ingredients and allergens** to print the list (allergens in capitals) under
the name. A batch's label reads the recipe the batch was made by, which need
not be the main one; a batch made from two recipes gets no list, since neither
is its own. It is never printed smaller than the letter the EU regulation
allows on a small package; a label too small for it is refused and asks for a
larger size.

### 12.5 Planning batches ahead

A batch planned with **Plan it** for a later day shows on
**Production → Plan**.

- **The period** — **Week** or **Month**, with arrows for the previous and the
  next one. The planned batches stand under their days (a list by day on a
  phone). A batch with no day does not appear here.
- **Moving a batch** — **Move** on a batch asks for a new day and saves it.
  Moving it changes what the batches planned before it leave on the shelf, so
  the coverage of the others can change too.
- **What the planned batches need** — one list of everything the batches of the
  period take, ingredient by ingredient, with **Needed** and three columns that
  answer *do I have it?*:
  - **In stock** — what is left on the shelf for this period, after the batches
    planned before it have taken their share: a kilo on the shelf is not
    offered to two batches.
  - **On order** — what open purchase orders will bring, with their expected
    dates. The column is absent while purchasing is off. A delivery ordered
    for one batch is not counted again for a later one.
  - **Missing** — what is needed less what is in stock and on order.

  Each batch reads **Covered** when every ingredient it needs is there,
  **Partly covered** when some of what it needs is there, and **Short** when
  none of it is.

  An ingredient with a recipe of its own counts on what the shelf holds of it
  and on batches of it planned for the same day or earlier — never on a batch
  planned after it. An ingredient whose unit cannot be compared with stock is
  named under the list and not counted.

**Order what is missing** turns the missing quantities into action:

- **One draft purchase order per supplier and currency**, from each
  ingredient's best price in the supplier's own unit. Offers in your own
  currency come first, and prices in different currencies are never compared by
  their numbers. A volume price the shortage does not reach is not bought,
  unless the whole order costs less that way. The orders are drafts: check and
  send them from Purchasing.
- **An ingredient with no supplier** goes to the shopping list instead.
- **An ingredient you make yourself** — it has a recipe of its own — is not
  bought: **Plan batches of what is missing** proposes it as a planned batch
  for its day.

The message after the click says how many draft orders were created, how many
ingredients went to the shopping list and how many are to be made; an
ingredient with neither a supplier nor a list is counted as left over. A product
you make that falls below its reorder minimum is proposed as a batch in To do
and in the reorder alerts, not as a purchase.

### 12.6 One batch packed into jars of several sizes

A pot of jam goes into 250 g jars and 500 g jars. Make it in two steps, so the
stock, the batch and the cost of each size are right:

1. **The bulk product.** Give the jam itself a product counted by the
   kilogram — *Plum jam (bulk)* — and a recipe for it: the fruit, the sugar,
   and a yield of what one pot gives, say 10 kg. Its batch puts the kilograms
   that came out on a shelf, under a number of their own.
2. **A packing recipe per size.** *Plum jam 250 g* takes 0.25 kg of the bulk
   product, one 250 ml jar and one lid, and yields one jar; *Plum jam 500 g*
   takes 0.5 kg, a 500 ml jar and a lid. Each size has its own price, label
   and stock.

Then pack: a batch of *Plum jam 250 g* for twenty jars takes 5 kg of the bulk
jam from its shelf — the packing batch lists the bulk jam, not the fruit it was
made of — and twenty jars and lids. If only 4.8 kg went into the jars, write
4.8 under **Ingredients used**: 4.8 kg leaves the bulk stock and the jars cost
what really went into them. A packing recipe often allows such differences
(**Allowed** under *Another amount than in the recipe*), since the last
spoonfuls never divide evenly. What is left of the bulk jam stays on its shelf
for the next packing batch, with the number and best-before of the pot it came
from.

---

## 13. Partners and approvals

### Partners

**Partners** is the directory of suppliers, customers, partners that are both,
service providers, manufacturers and employees — with codes, tax IDs and contact details.
**New partner** adds one, **Import** reads XLSX or CSV (a country may be its
two-letter code or its name; a row that names the company it belongs to, as
Odoo's contact export does, becomes that company's contact person — whether the
same file adds the company or the company is already here — with their name,
e-mail and phone in its notes). On the screen a partner is
deactivated rather than deleted. The API can also delete one outright
(`DELETE /partners/{id}`) while no open purchase order names it: the products,
documents and orders that named it then name no partner, a document already
confirmed keeps the details it copied, and the audit log keeps who the partner
was. Warehouse documents copy the partner's details when they are confirmed, so later
changes to the partner do not rewrite them.

A click on a partner in the list opens a quick look at its details, with the
number of its documents, its turnover and its last activity. The turnover and
the last activity count only completed documents — the goods actually received
or issued — while the number of documents covers every document that has left
draft unless it was cancelled, the same set its **Documents** tab lists.
**Open the
partner's page** leads to a page of its own: its header names the partner and
holds **Edit** and the actions the modules add, and its tabs start with
**Details** — the partner's fields, switched off or back on there — followed by
one tab for each module that keeps the partner's records: **Purchases** with the
purchase orders placed with it, **Documents** with its warehouse documents,
**Sales** with the customer's orders, terms and standing orders (16.8),
**Order link** with the private page they order from (17.1), and
**Rentals** with its **Rental history** — the loans out now, the next bookings
and the latest past ones. **Purchases** and **Documents** carry the number the
partners list shows (documents without drafts or cancellations, purchase orders
of every status) and list the latest ten, newest first, with a button to the
full list filtered to the partner; **Rentals** shows the first five and has
**View all bookings** for the rest. The quick look links to each tab by the
same name, with the number where the tab counts one, and a tab's address
(`/partners/<id>?tab=documents`) opens that tab directly. A tab appears only
while its module is on, and only to a role that may read that module's
records.

A partner who holds your goods at one of their locations (chapter 2, *A
location at a partner*) shows them on their sheet, and on the **Details** tab
of their page, under **Goods at this partner**: each product with its quantity and its value at your own cost. With
the **Warehouse** module on, **Sold at this partner** lists what sold there
over the dates you choose, each delivery on the date the document register
files it under, and **Settle** books what the partner reports: pick
the location, say whether you enter **What is left** or **What sold**, and give
each product its quantity and, if you like, a unit price. What is left is
taken from what the records say is there — a batch held or past its date
cannot be sold, so the sheet names it beside the figure instead of counting it
— and the sheet shows beside each product what that leaves sold before you
book it; the difference leaves the
location as one delivery to that partner, posted in one press; the rest stays.
Inventari refuses more left than there is, or a settlement where nothing sold.
With **Sales** on, the partner's **Sales** tab settles the same goods as an
order, so that what they owe is counted too (16.8).

An organization in Poland, France or Spain expects the partner's tax ID on a
warehouse document naming that partner — the country's law or business
practice asks it of businesses. That country default only warns: a missing
number is shown on the document and on the posted result with a link to the
partner, and the document can still be confirmed. Turning on **Require partner
tax ID** under **Partner requirements** in **Warehouse → Configuration →
Numbering and prices** makes the requirement the profile's own; a confirmation
is then refused, the message names the partner and the ways out, and the
refusal links to the partner where the number is filled in. German law asks for
no recipient tax ID on a delivery or a receipt, so a German organization
neither warns nor refuses; it can turn the requirement on in the same place. A
private person has none: tick **Private person (consumer)** on the partner and
their documents confirm without a warning or refusal. The quick form that opens
from a document's partner field asks for the tax ID and the tick too, so a new
customer is ready without leaving the document. The three ways out of a refusal
are: add the tax ID, mark the partner as a private person, or turn off
**Require partner tax ID** in the Warehouse configuration.

### Approvals

**Approvals → Workflows → Create Workflow**: what it applies to — documents,
purchase orders or equipment check-outs; who it applies to (everyone, or
chosen people and roles; submissions by anyone else go through without
approval); and its stages, each approved by **Anyone who may approve** or by
**People named** (**Add everyone with a role** fills that list with the people
who hold a role today; later changes to the role do not follow).
**Approvals** (the dashboard) lists requests to **Approve** or **Reject**. Pending approvals also show in the launcher's
**To do**.

---

## 14. Settings and administration

**Settings** (the gear, or **Settings** in the avatar menu on a phone). Everyone
sees **General**, **People** (the members on the General page, listed as an
entry of its own), **My profile** and **About** — the version, the licence and
a link to the source code. The rest is for administrators, or for a role that
holds the permission a page asks for (**Production** shows to whoever may
manage production). A screen your role may not open says which permission it
lacks and whom to ask.

- **General** — the organization's name, currency and time zone; the details
  printed on documents (tax ID, address, logo); and **People**: members and
  their roles, registration requests (the instance's superuser only),
  **Invite User** and issued invitations, and, with API Keys on,
  **Assistants** (below).
  Also whether products used by modules show in general lists, and whether
  permanent deletion is allowed — for archived products and for archived
  equipment assets alike. Changing the currency does not convert
  amounts already recorded. At the foot, **Export** downloads a copy of your
  products and **Import** adds products in bulk. An administrator also has
  **Copy of all data** there: one ZIP with every record of the organization,
  the modules' included, and the uploaded files. It is prepared in the
  background, the row says how far it is, and then **Download the copy** serves
  it for a day. Each table is a file of JSON lines under `data/`, the uploads
  are under `files/`, and the `README.md` inside says what each file holds and
  what was left out: passwords, API keys and other stored secrets. Asking for a
  copy and downloading it are entries in the Audit Log. Inventari does not read
  a copy back in: restoring an installation is what the operator's backup is
  for (see [DEPLOYMENT.md](../DEPLOYMENT.md)).
- **My profile** — your name, the language the app speaks to you, your
  password and **Your view**: the whole app, or just one module that can stand
  alone. It changes only what you see. **Show all** in the header takes you
  back. It is not offered while the whole workspace shows one module.
- **Workspace mode** — the one place that decides which modules the workspace
  shows. Changing the choice made at setup: **What will change** lists the
  modules to be switched on and off before you **Apply**. Modules you switched
  on yourself are kept, unless they need a module the change switches off
  (listed under **Also switch off**). The mode's defaults overwrite the current
  settings named under **Reset settings for**, and switching back does not
  bring them back. Every switched-on module that can stand alone has a switch
  worded **Show only** followed by its name:
  it narrows the whole workspace to that module and switches the others off,
  and turning it off again shows all of them.
- **Modules** — every module with **Activate** and **Deactivate**, except
  Statistics and Label Printing, which are always on. Activating a module that
  needs others offers to switch them all on together, and **Open** on the card
  of a module that is on leads to its first screen. Switching a module off
  hides its screens; its data stays.
- **Email** — the SMTP server for invitations, purchase orders and
  notifications, with **Send Test Email** and a list of mail that never
  arrived, going back 120 days unless the installation is set up otherwise.
  The server has to have a public address unless whoever runs the installation
  allows one on their own network.
- **Backups** (the superuser only) — the copies of the whole installation the
  server keeps: when each was made, its size, and how many products, records,
  people and files it holds, so that a copy that suddenly holds less stands out.
  **Back up now** makes one within seconds; it replaces the copy kept for today,
  this week and this month. When no new backup has been made for more than a day,
  or a part cannot be copied, the page says so and a notification comes, again
  every week until it is mended. A backup is put back on the server, not here:
  the page links to the steps.
- **AI connections** — the AI providers Inventari may use (hosted services such
  as OpenAI, Anthropic, Gemini or OpenRouter, or a local model through Ollama,
  LM Studio or vLLM), with **Test connection**, and which connection serves
  *Read a product from a photo*, *Read a recipe from text* and, with Sales on,
  *Orders from a message* and *Orders from a photo of a list*.
- **Audit Log** — every change, with filters and **Export CSV**.
- **Access & Roles** — the built-in roles (Administrator, Manager, Member,
  Viewer) and your own, with **Create role** and a list of permissions.
- **API Keys** (with its module on) — **Generate New Key** for scripts and other
  systems: its permissions are grouped by module, with a search above them. A new
  key starts read-only; tick a write permission only if the key must
  change data (at most what you can do yourself), or choose **Printing only**
  for the print agent's queue (its blank-label modes need a key that reads
  products). Each key's permissions are
  listed beside it. A key is shown once and travels in the `X-API-Key` header.
  A key made here acts as you; for an AI agent or an automation that should
  act under its own name, add an assistant instead.
- **Webhooks** (with its module on) — **Add webhook**: a URL, a signing secret
  and the events that call it, with delivery logs kept 30 days unless
**Log retention (days)** says otherwise.
- **Approvals**, **MCP Server**, **Statistics** and **Production** — the
  settings of those modules.

**Assistants** are accounts for an AI agent or an automation (n8n, Home
Assistant, a script): a name, what it may do, and its own keys. There is no
e-mail and no password, so nobody signs in as one; only its keys work. An
administrator adds one under **Settings → General → People → Add assistant**
(the **API Keys** module must be on) and is shown its first key once, in the
same step.

- **What it may do** is **Viewer**, **Member**, or one of your own roles. An
  assistant can never be an administrator, approve or reject anything, manage
  members, roles, settings or keys. Only roles without any of that are offered,
  and if a role it holds is widened later, the extra permissions have no effect
  on it and its row names them.
- **Its keys** follow it: narrow what the assistant may do and every key is
  narrowed at once. Each can be replaced or revoked, and **New key** adds
  another.
- **It never changes stock.** Every door refuses it: a quantity, a move, a
  count, confirming or completing a document. It prepares, a person decides.
- **Its name** carries the mark *(assistant)*, so the history, documents and
  the audit log say who did something and that it was not a person.
- **Switch off** stops all its keys from their next request. What it did stays
  in the history, and switching it on brings the keys back. When the last person
  of an organization leaves it, moves to another one or has their account
  erased, its assistants are switched off.
- An approval workflow can name an assistant under **Who it applies to**, never
  as an approver. It is not offered where only a person makes sense, such as
  an assignee, and is sent no mail.

The **MCP Server** module (it needs **API Keys**) lets an AI agent work with the
workspace over the Model Context Protocol. Its page, opened from the **MCP
Server** tile on the launcher, shows the address the agent connects to. The
agent sends an API key that has **Use the MCP endpoint** in the `X-API-Key`
header — an assistant's key (above) has it, and what the agent writes is then
recorded under the assistant. It is offered only the tools the key's other permissions allow,
described in the language it asks for, and a quantity it writes in an unclear
form or finer than three decimals is refused instead of rounded. An
administrator lists the hosts the address answers on under **Settings → MCP
Server**.

**A receipt prepared by an assistant.** Give the agent a photo or a PDF of a
supplier's document and it writes one receipt in **Warehouse**: the supplier,
the document's number, and each line with its quantity, unit, batch and date.
Inventari reads no image itself; your agent does. No stock changes. Open the
receipt and the page says who prepared it and asks for one answer:

- **Approve** makes it ready to receive. Stock grows when the goods are
  received, as with any receipt.
- **Correct** opens it for editing. A line marked *No product matched* needs a
  product chosen before the receipt can be approved.
- **Reject** cancels it. The reason you give is what the agent reads.

Where an approval workflow for documents is active, the receipt waits for its
approver instead, whoever the workflow names under **Who it applies to**. A
receipt with a line that has no product stays a draft until somebody corrects
it. The same supplier document prepared again is answered with the receipt that
is already there.

![The demo's module store: seventeen of the nineteen modules switched on — API keys, approvals, equipment tracking, label printing, MCP server, nutrition info, order link, partners, production, purchase orders, recipes, rentals, sales, shopping lists, statistics, stock takes and the warehouse — with photo recognition and webhooks left off; label printing and statistics marked core and always on, every other module official; each with its version and what it uses: the database, files, background tasks or internet access](images/app-store.webp)

---

## 15. Statistics

**Inventory → Statistics**:

- **Overview** — *Inventory Health Check*: what needs attention, what is running
  low and the estimated value; **Show detailed stats** for distribution by
  location and category, the expiry forecast and costs.
- **Analytics** — stock age and rotation, alerts (forgotten products, missing
  staples, things expiring or expired), a spending forecast and purchase
  patterns.
- **Waste** — what was thrown away over the last 7, 30, 90 or 365 days, per
  product: the quantity, the weight or volume where the unit or the product's
  unit weight says it, and the value where the goods have a price. Without
  prices you still see the quantities.
- **Reconciliation** — a check that your stock agrees with its history: the
  shelf against the movement journal, and the cost history against the shelf.
  It runs by itself every six hours and tells administrators when the picture
  changes.

---

## 16. Sales

**Sales** takes a customer's order, holds the goods for it, ships it in as many
parts as it takes and shows what the customer owes. It works on top of
**Warehouse** and **Partners**: a customer is a partner (chapter 13), and what
an order holds and ships is a warehouse document (chapter 10).

### 16.1 What waits for you

**Sales → Start** counts the orders **To confirm**, the ones that are **Late**,
the ones **Ready to hand over**, the ones **Waiting for goods**, and what is
**Owed now**. Under the counts:

- **To do** lists what needs a person, such as an order a customer sent or
  goods that have arrived for a line that waited. Late orders come first, each
  marked **Late**. A row opens its order. **Show** narrows the list to one
  kind.
- **Standing orders that need you** appears when an order that repeats could
  not be written or confirmed, and says why (16.8).
- **To pay now** lists what is owed, a row for each order: the customer, the
  order's number, the day it is due and the amount, with **Record payment**
  beside it.

![The Start screen of Sales: one order to confirm, one late, none ready to hand over, one waiting for goods that have arrived and $7.00 owed; under it the to-do list with an order of two lines from Corner Deli to check and confirm and the goods that arrived for Rose Café, and the $7.00 Rose Café has to pay with a Record payment link](images/sales-start.webp)

**Orders** lists every order and offer, with a search and a filter by status
(**All statuses** until you choose one).
**How it works** on Start explains the module in one page.

### 16.2 Writing an offer or an order

Press **New order** on Start, on a partner's **Sales** tab, or in the quick
actions of the search box.

1. Pick the **Customer**; **Add customer** in the same field writes down a new
   one without leaving the order, if your role may add partners. Leave **Days
   to pay** and **Delivery address** empty to take them from the customer's
   terms (16.8).
2. Set the **Delivery date**, and under **Hand-over** choose **Delivery** or
   **Pickup in person**. Tick **Urgent** for an order that should get arriving
   goods before the others. **Customer's order number** and a **Note** are
   optional.
3. Under **Lines**, press **Add a product** and type the quantity, or **Add a
   service** for a fee such as transport. **As last time** fills in the
   products of the customer's last order at today's prices; add its services
   and fees again yourself. Pressing Enter in the last quantity adds another
   line. **Discount %** takes a percentage off a line.
4. Press **Save and confirm** to confirm it and hold at once the goods that
   are in stock, or **Save as offer** to send a proposal that holds nothing.
   An offer can carry a date in **Offer valid until**.

In a home organization the form is shorter: the customer, what and how many,
**For when**, **Collected or delivered?** and a **Note**. The delivery address
appears once you choose delivery. The other fields are under **More details**,
whose line names every value inside, such as the customer's days to pay, so
you see it without opening them. **Give a discount on a product** there adds
**Discount %** to the lines.

**Where a line's price comes from.** You do not type it: choosing a product
shows its **Price before tax** for this customer. The order's page then says
beside each line which price it was:

1. *customer's own price*, when one was agreed with them;
2. otherwise *price list: …*, the price on the list the customer is on, lower
   from a larger quantity if the list says so;
3. otherwise *base price*.

A product with none of these asks you to type a price. If you may set prices
and the product has no price of its own yet, **Keep … as the price of …** under
the line saves what you typed as its *base price* for the next orders. To charge something else
on one order, save it, press **Edit** on the line and change **Price before tax
and discount**; the line then reads *typed by hand*. An order keeps the prices
it was written with: changing a price list later does not change it.

**Send by e-mail** on the order's page mails the offer or the confirmation to
the customer. While an order is open, **Edit details** changes its dates,
address and terms, **Edit** on a line its quantity, price and discount, and
**Add lines** adds more. A line that has started to ship keeps its price and
discount. Once the order is confirmed, **Download confirmation (PDF)** stands
among the buttons at the top of its page, and on a phone behind the three dots.

### 16.3 Confirming holds the goods

Confirm with **Save and confirm** on a new order, or with **Confirm** on an
offer. An offer past its date asks for a new **Offer valid until** first.

Confirming writes a delivery in the warehouse for the goods that are in stock
and reserves them on it, so what is sold here cannot be sold again to someone
else. The goods come from the place set on **Prices** under **Goods ship from**
(16.9) and from every place under it, so a warehouse set there gives out what
stands on its shelves; receiving and quarantine areas under it are left out.
The delivery names the shelf each line is taken from. If your warehouse asks
for approval of deliveries, the order's line reads **Ready to hand over** and
the delivery under **Delivery documents** reads *Reserved, waiting for
approval* until someone decides.

An order for goods is not confirmed for a customer who has to have a tax ID and
has none: where the Warehouse configuration requires it and, when that setting
was left untouched, in Poland, France and Spain, where a warehouse document
would only warn (chapter 13). Add the number, or mark the partner as a private
person.

A line with too little in stock is still confirmed: what is there is reserved,
and the rest waits. When goods arrive for it, Start says so, and **Reserve what
is there now** on the order takes them. An order of services only, or of goods
none of which are in stock, is confirmed without a delivery: there is nothing
to reserve yet.

![Order ZK/2026/D001 for Rose Café, late and partly paid, with a button that reserves the goods that have arrived: 20 packs of almonds and 10 baking powders, five of each shipped, each line with its base price, its total and the buttons that find a source for the rest or order it from a supplier; below them $107.00 shipped, a $100.00 advance, $7.00 owed, and the shipped delivery OUT/2026/003](images/sales-order.webp)

### 16.4 Promising what is short

While you write an order, a line that asks for more than is free says how much
is short and offers what to do: sell only what is there, let the rest wait for
stock, or take it from a batch planned in Production or from an open purchase
order. When nothing is on its way and you make the product yourself, **Plan a
run** plans a batch for the **Day of the run** you give. The choice takes
effect only with **Save and confirm**; an offer keeps no choice.

On a confirmed order the same is done from the line:

- *Find a source for …*, with the missing quantity, opens a sheet. Under
  **Where it comes from** pick a planned batch or a purchase order, each with
  its date and what is still free on it, or **Plan a new run**. Then press
  **Promise**. With nothing on its way and no run to plan, the sheet says so
  and offers to order the goods from a supplier, where you may.
- *Order … from a supplier* drafts a purchase order for the missing quantity.
  It shows with **Purchase Orders** on, for people who may write purchase
  orders.

When the promised goods arrive, they are reserved for the order without you.
Several orders waiting for the same goods get them in this order: urgent ones,
then the earliest delivery date, then the oldest order. If the source moves to
another day, brings less or is cancelled, the order and Start say so.
**Withdraw promise** lets a source go so that you can find another; **Dismiss**
clears the note about one that was cancelled or brought too little.

### 16.5 Shipping, in parts if need be

- **From the order.** **Hand over the order** — **Hand over for pickup** when
  the customer collects — ships everything that is there for the order in one
  press and takes it off the shelf. What is missing stays on the order as still
  to go, and the order reads **Partly shipped**, or **Partly picked up** when
  the customer collects. Press it again when the rest is there. Once everything
  has left, it reads **Shipped**, or **Picked up**.
- **From the warehouse.** The delivery is an ordinary warehouse document,
  listed on the order under **Delivery documents**. Open it to pick, pack and
  ship it as chapter 10 describes. Picking less than the document asks for
  leaves the rest to go here too.

If the rest will never go, **Close the order** lets it go and keeps what was
shipped. **Cancel the order** releases what is reserved; what has shipped stays
shipped. Either can carry a reason.

Each shipment also leaves a record under **Invoice** on the order. Inventari
does not issue invoices: **Copy invoice data**, **Download CSV** or **Download
JSON** hands the record to your invoicing program, and **Enter invoice number**
keeps the number that program gave it.

### 16.6 Payments and what is owed

Inventari takes no money: it goes through your till or your accounting
program, and you note on the order what arrived.

**Mark as paid** in the **Payments** card records, in one press, everything
still missing as a payment dated today: the order's whole value less returned
goods, whether or not the goods have left, and only the rest after an advance.
The button is there while something is missing, and not on an offer or an order
still waiting to be confirmed.

**Record a payment** is for an advance or a part: it asks for the **Amount**,
the day it was **Paid on** and a **Note**; **Save payment** keeps it. The
**Payments** card shows:

- **Shipped value** — what has left, with tax;
- **Paid** — the payments added up;
- **Owed now** — the shipped value less what was paid. Money taken before the
  goods leave is an advance: it lowers what will be owed and is never shown as
  too much;
- **Due on** — the day it has to be paid by, counted from the shipment;
- **Balance to return** — what the customer paid too much. It shows on an
  order you closed or cancelled, and on one with goods returned once everything
  ordered has shipped.

To give money back, or to take back a mark made by mistake, record a payment
with a negative amount.

### 16.7 A return from the customer

1. On the order, press **Record a return**. It is there once something has
   shipped.
2. Type how much of each product comes back. It cannot be more than was
   shipped.
3. Choose the **Reason for the return**; **Other** needs a **Note**.
4. Press **Record the return**.

The return is now listed under **Delivery documents** as **Return expected**,
with one document for each shipment the goods left on: goods that went out in
parts can give several. Open each of them and receive its goods when they are
really back, as any receipt (chapter 10). Each then reads **Returned**: its
goods are in stock, the order shows that much less shipped and the customer
owes less. Money already paid is given back as a negative payment (16.6).
The shipment's record under **Invoice** drops the returned goods too, and goes
away when nothing is left to invoice, unless it was already sent to your
invoicing program or invoiced; correct that invoice in the program.

### 16.8 A customer's terms and standing orders

A partner's page has a **Sales** tab with their orders, what they owe, **New
order** and **Order as last time**. **Edit** beside **Terms** sets what every
new order for them starts from: their price list, **Days to pay**, the
**Delivery address**, and **Minimum shelf life left, %** if they only take
goods with enough time ahead.

A customer who takes the same goods again and again gets a standing order.
Every product on it needs a price for this customer first (16.9), or it cannot
be saved. You do not type a product's price there, only that of a service or
fee.

1. On the **Sales** tab, press **New standing order**.
2. Set how often under **Every** — a number of days or weeks — and the first
   day under **Next order on**. **Ends on (optional)** stops it.
3. Add the lines and save.

On each due day Inventari writes the order at that day's prices and confirms
it. Tick **Write standing orders as offers** in the terms to have it wait as an
offer for you to confirm. An order that could not be written or confirmed shows
on Start. If several due days were missed, only the latest one is written. The
days to come count as demand when you plan production.

No order is written for an inactive customer, and their days do not count as
demand. When a day comes due, **Standing orders that need you** on Start names
the customer and says why. Open the row and either press **Activate** on the
partner's page, or remove the standing order on the **Sales** tab. Once the
customer is active again, a missed day is written within the hour, only the
latest one, and the standing order goes on from there. Orders already written
stay as they are.

If the partner sells your goods from their own shelf, **Goods at the partner**
on the same tab settles them: type what is left and press **Settle what sold**.
It writes the order and its delivery at the partner's prices.

### 16.9 Prices and price lists

**Sales → Prices**. Under **Show**, pick whose prices the table lists:

- **Base prices** — what everyone pays unless something else is agreed. Type
  the price in the row; it is saved when you leave the field, and emptying the
  field removes it.
- **A customer's prices** — pick the customer (**Add customer** in the field
  writes down a new one) and type a price in a row to agree one for them alone.
  **Where from** says where each price comes from; emptying the field returns
  the customer to their list or the base price.
- **A price list** — the prices one list gives, to look at or **Print**.

To make a list, unfold **Price lists**:

1. Give it a **Name** and, if the whole list follows the base price, a
   percentage under **Percent over base (−10 for 10% off)**. Press **Add a
   list**.
2. For a product with a price of its own on the list, choose the product, type
   the **Price before tax** and press **Add price**. Fill in **From quantity**
   to make the price apply from that quantity up.
3. Put customers on the list in their terms (16.8).

People who may see costs also see each product's **Cost** and **Profit (% of
price)**. **Goods ship from** on the same screen sets where goods are taken
from when an order is confirmed. Quarantine locations are not offered there.
With nothing chosen, the field names the warehouse's default location, or asks
you to choose one when there is none.

![The Prices screen showing the price list Cafés and delis: almonds at $11.50, baking powder at $8.19, bananas at $22.08 and broccoli at $4.97, each marked as coming from the list, with its cost and the profit as a percent of the price — 57.8% on almonds, −3.4% on broccoli — and above the table the folded price lists and the location orders ship from](images/sales-prices.webp)

### 16.10 Orders that arrive as a message or a sheet

**From a message.** With an AI connection chosen for it in **Settings → AI
connections** (chapter 14), press **From a message** on Start or on a new
order. Paste the text under **E-mail or text message** and press **Read the
message**, or take a picture of a handwritten list with **Photograph or choose
a list**. Inventari drafts the lines and shows beside each what the message
said. A line marked **Not matched to a product** or **No quantity** has to be
completed or removed. Nothing is saved until you check the draft and save the
order yourself.

**From a sheet.** **Sales → Import** takes a CSV or a spreadsheet with one row
per line. Say which column is which; rows with the same customer and customer's
order number become one order. A row that cannot be read is refused with its
reason, along with the rest of its order. The orders made wait under **To
confirm**; open each and press **Confirm**.

### 16.11 Confirming an order the customer sent

An order sent through an Order link (chapter 17) waits on Start under **To
confirm**. It holds no goods yet, and nobody picking sees it. Open it with
**Check and confirm**:

1. Compare **Customer asked** with **Availability**. Type another quantity
   under **You confirm** if you will send less or more.
2. For a line that is short, answer **What about the rest?**. Where some of it
   is there, choose *Only …* to sell just that, or *… waits for stock*. Where
   none is there, choose **Waits for stock** or **Remove line**. An order keeps
   at least one line: if you will send nothing, refuse it.
3. Check the **Delivery date**; the day the customer asked for stands beside
   it. **Add delivery** adds a delivery charge.
4. Press **Confirm and reserve**. The goods that are in stock are held, and
   the customer sees what you changed beside what they asked for.

To say no, press **Refuse**. **Quick reason** fills in a common answer, which
you can rewrite under **Reason for the customer**; then press **Refuse and tell
the customer**.

The customer learns of either by e-mail and on their page. When no e-mail can
reach them, the order says so: call or text them.

![Order ZK/2026/D003 as Corner Deli sent it through their link, marked To confirm, with the Refuse and Confirm and reserve buttons and a note that no e-mail can reach this customer: 8 packs of almonds and 2 kg of bananas, each with what the customer asked for, the quantity to confirm and how much is available, wanted on December 26, $148.00 in all, with nothing reserved yet](images/sales-incoming-order.webp)

### 16.12 The sales and margin report

**Sales → Sales & margin** is for people whose role may **See cost and
margin**. Pick a month or **Last 12 months** in the drop-down at the top, which
shows the month chosen. It counts what was shipped in that time, before tax:

- **Sales before tax**, with how much of it was services;
- **Cost of goods sold**, at what the delivered goods cost you;
- **Margin**, in money and in percent. Goods whose cost is not known, and
  services, are left out of it, and the report says how much that was;
- **Owed now**, by all customers today.

**By product** lists each product's quantity, sales, cost and margin in
percent. **By customer** lists each customer's number of orders, sales and
margin in percent. A return lowers the month the goods came back in.
**Download CSV** takes the figures out line by line.

![Sales and margin for December 2026: $107.00 of sales before tax, $44.40 of cost, a margin of $62.60 or 58.5% and $7.00 owed by one customer; by product, almonds with a margin of 65.8% and baking powder with 48.3%, and by customer, Rose Café](images/sales-report.webp)

---

## 17. Order link

**Order link** gives a customer a private page where they order from you
without an account, at their own prices. Every order waits until you confirm
it. The module needs **Sales**, and your installation has to be reachable from
the internet for a customer to open the page: **Order link → Settings** shows
under **Address in links** which address the links carry.

### 17.1 Giving a customer their link

The page offers every product that has a selling price for the customer, so set
prices first (16.9). While no product has one, the tab and **Issue a link** say
that this customer has nothing to order, and **Set prices** opens the prices.

1. Open the customer under **Partners** and choose the **Order link** tab.
2. Press **Issue and copy** and paste the link into a message to them, or
   **Issue and send** to mail it. Mailing needs the customer's e-mail address
   and an e-mail server; without them the tab says what is missing.

**Order link → Links → Issue a link** issues one too, for a customer you pick
there or add with **Add customer**. The list opens on the links that are
**Working**, with the switched-off ones a tab away. It shows each customer's
link with its state, when it was last used and whether an order is waiting;
**Open** leads to the customer's tab.

Each customer has one link, and it is the only key to their page: whoever holds
it sees their prices and orders and can order in their name.

### 17.2 Sending it again, replacing it, switching it off

On the customer's **Order link** tab:

- **Copy link** or **Send link** gives the same link again, when the customer
  has lost it.
- **New link** replaces it, when it reached the wrong person. The old link
  stops working at once and the new one is copied for you to pass on.
- **Switch off** stops the link, and the customer can no longer order. **Issue
  a new link** lets them back in.

For a working link the tab also says when it was **Issued**, **Last opened** and
**Last used**, and whom it was **Sent to**; for a switched-off one, when it was
**Switched off**, by whom, and when it was **Last used**. **Link history** holds
what happened to it before. **Orders from the link** lists what came through it.

### 17.3 What the customer sees

The page opens in any browser, on a phone or a computer. On it the customer
can:

- **Order.** **Offer** lists the products with their price including tax and
  the net price beside it, what a larger quantity costs and whether they are
  available. A product that is not in stock is **on order**, with the day it
  can come from when a planned batch or an open purchase still has some that
  nobody was promised. The customer types quantities, chooses a **Wanted day**,
  may add **Your order number** (not asked of a private person) and **Notes**,
  and presses **Send order**. The page answers with the order's number. With
  nothing on offer the page says so and shows no order form.
- **Repeat an order** with **Same as last time**, which fills in the products
  still on offer, at today's prices.
- **Follow it** under **Your orders**: whether it waits, was confirmed, sent
  out or refused, and what you changed when you confirmed. An order your
  records have as paid in full says **Paid**, unless more was paid than it comes
  to. Otherwise the page says nothing about money beyond the order's value and
  the price of each line, and it takes no payments.
- **Download the documents**: the **Confirmation** (PDF) once you confirmed
  the order, and a **Packing slip** (PDF) for each shipment that went out in
  packages (your own note on the order is left out of their confirmation).
- **Change their mind** while the order waits for you. **Change order** puts it
  back into the form, and nothing changes until they press **Send the changed
  order**, which sends it under a new number in place of the waiting one.
  **Withdraw order**, then **Yes, withdraw**, takes it back.

A customer who opens the link you replaced last can press **Send the current
link**: the new one goes to the e-mail address you keep for them, and nowhere
else. The button is there for 30 days after the replacement, while the new link
works, and only if the installation can e-mail that customer; it sends once a
day. An older or switched-off link tells them to contact you.

The order confirmation you print or mail carries the link too, as a QR code at
the end, while the customer has a working one. Hand it only to the customer:
whoever scans the code can order in their name. A packing slip never carries
it.

![Village Shop's order page on a phone, from Larkspur Trading Co.: baking powder at $8.90, bananas at $24.00 a kilogram, broccoli and almonds, all available now, with 4 baking powders and 6 packs of almonds typed in and the value of each](images/order-link-page.webp)

### 17.4 When an order arrives

People who may save sales orders get a notification, and the order appears in
Sales under **To confirm**. To have a mail sent as well, add an address under
**E-mail to** in **Order link → Settings** and press **Save**.

Nothing is reserved until you answer. Check the order in Sales, then confirm or
refuse it as section 16.11 describes. The customer's page shows your answer.

### 17.5 Which days may be asked for

**Order link → Settings → Earliest day** decides which days the page offers:

- **Days to prepare** — how many calendar days after the order the goods can go
  at the earliest. With 1, an order sent on Monday can be for Tuesday.
- **Cutoff hour** — an order sent after it counts as the next day's.
- **Delivery days** — the days of the week you deliver on. If the earliest day
  is not one of them, the next one that is counts.

The hours are those of your organization's time zone, and the screen says what
the earliest day is right now under the saved settings.

From the earliest day on, the list under **Wanted day** offers at most 60
delivery days, and none more than 365 days after the earliest one.

The same settings hold what the customer sees. Under **Availability** the page
says only whether a product is in stock, or shows the exact free quantity.
**Phone on the page** and **E-mail on the page** tell customers how to reach
you.

No change on this screen takes effect until you press **Save** in the bar that
appears at the bottom once you have changed something.

---

## 18. Key ideas

- **CSV files.** A CSV file you download for a spreadsheet follows your interface
  language. Where the language writes a decimal comma, columns are separated by
  semicolons and numbers have a comma; in English, commas and a dot. Imports
  read both. The CSV of an invoice record is for your invoicing program and keeps
  commas and a dot in every language.

- **Product and record.** A *product* is a thing you keep — "Earl Grey Tea,
  Orchard & Oak". A *record* is a quantity of it in one location, with its own
  expiry date and price. The product list shows records (in a *Food & Home*
  organization, one row for each product); **Stock levels**, under **Inventory →
  Stock**, shows each product location by location.
- **Batch.** Goods received together under one batch or serial number, tracked
  with their expiry date and state (chapter 6).
- **Reservation.** Stock held for a confirmed outgoing document. It is still on
  the shelf, but no longer available to others.
- **Movement.** Every change of location or quantity, kept in the movement
  journal.
- **Cost and FIFO.** Each receipt brings goods in at its own cost. Goods leave
  taking the oldest cost first; what remains is valued at the cost of what has
  not left yet.
- **Backorder.** A draft for the part of a document that did not arrive or ship.
- **Period.** A calendar month of documents, which can be closed to freeze it.
