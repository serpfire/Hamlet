// Which part of an app an item is about, for any app: one whose parts are named, and one that has only its folders.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fromFolders } from "../src/folders.ts";
import { layoutProblems, Places, readLayout, type Layout } from "../src/places.ts";
import { readProject } from "../src/project.ts";

const LAYOUT: Layout = { routes: "Page:", leaves: "Only read:", parts: [
  { name: "Shop", names: ["Store"], paths: ["/shop/"], parts: [
    { name: "Basket", routes: ["/basket"], paths: ["lib/basket"], words: ["cart"] },
    { name: "Checkout", routes: ["/basket/pay"], paths: ["lib/basket-pay", "views/Pay"], words: ["pay", "payment"] },
    { name: "Search", paths: ["lib/find"] },
  ] },
  { name: "Kitchen", paths: ["kitchen/"], parts: [{ name: "Oven", paths: ["kitchen/oven"], words: ["temperature"] }, { name: "Search", paths: ["kitchen/find"] }] },
  { name: "Back office", paths: ["/office/"] },
] };
const FILES = ["shop/lib/basket.ts", "shop/lib/basket-pay.ts", "shop/views/PayPage.vue", "shop/lib/find.ts", "shop/main.ts", "kitchen/oven/probe.ts", "kitchen/find.ts", "office/invoice.ts", "test/basket.test.ts", "docs/oven.md"];
const places = new Places(LAYOUT, FILES), of = (title: string, text = "", more: object = {}, up: string | null = null) => { const { at, by } = places.of({ title, text, said: places.read(`${title}\n${text}`), ...more }, up); return [at, by]; };

test("a title names its part in any of the ways people write it", () => {
  for (const title of ["Shop: it is slow", "[Shop] it is slow", "fix(shop): it is slow", "feat(Shop)!: it is slow", "Bug · Shop: it is slow", "Task · store: it is slow"]) assert.deepEqual(of(title), ["Shop", "title"], title);
  assert.deepEqual(of("Oven: it is slow"), ["Kitchen/Oven", "title"], "a smaller part can be named as well, when just one goes by that");
  assert.deepEqual([of("Search: it is slow"), of("Kitchen search is slow")], [[null, null], ["Kitchen/Search", "words"]], "two go by that, so it says nothing until the whole part is named as well");
  for (const title of ["[Bug] Shop: it is slow", "[Bug]: Shop: it is slow", "fix: Shop: it is slow"]) assert.deepEqual(of(title, "See kitchen/oven/probe.ts."), ["Shop", "title"], `${title}: the kind of work stands in front`);
  assert.deepEqual(of("shop/lib/basket: it is slow"), ["Shop/Basket", "title"], "its folder does as well");
  assert.deepEqual(of("It is slow", "", { labels: ["p1", "area: kitchen"] }), ["Kitchen", "label"]);
  assert.deepEqual(of("It is slow", "", { labels: ["Back office"] }), ["Back office", "label"]);
  assert.equal(places.bare("Bug · Shop: the basket is slow"), "The basket is slow");
  assert.equal(places.bare("Note: the basket is slow"), "Note: the basket is slow", "only a part is taken off");
});

test("within its part an item goes where its page is, then its files, then its words", () => {
  assert.deepEqual(of("Shop: it is slow", "Page: /basket/pay?x=1"), ["Shop/Checkout", "route"], "the longest address is the one meant");
  assert.deepEqual(of("Shop: it is slow", "Page: /basketball"), ["Shop", "title"], "an address ends where a folder of it does");
  assert.deepEqual(of("Shop: the cart is slow", "It is in shop/lib/find.ts."), ["Shop/Search", "files"], "a file says more than a word of the title");
  assert.deepEqual(of("Shop: the cart is slow", "It is in kitchen/oven/probe.ts."), ["Shop/Basket", "words"], "a file of another part says nothing of where in this one it is");
  assert.deepEqual(of("Shop: payments are slow"), ["Shop/Checkout", "words"], "also in the plural");
  assert.deepEqual(of("Shop: it is repaying"), ["Shop", "title"], "a word inside another is none");
  assert.deepEqual(of("Shop: it is slow", "", {}, "Shop/Search"), ["Shop/Search", "epic"]);
  assert.deepEqual(of("Shop: it is slow", "", {}, "Kitchen/Oven"), ["Shop", "title"], "its own title counts for more than its epic");
  assert.deepEqual(of("Shop: it is slow", "The cart. The cart and the payment."), ["Shop/Basket", "text"]);
  for (const text of ["The cart. A cart. The payment and the payments.", "The cart.", "## Cart\n**Cart**\nCart:\nIt is slow."]) assert.deepEqual(of("Shop: it is slow", text), ["Shop", "title"], `${text}: two that are said as often say nothing, and neither does one that is said once or in a heading`);
  assert.deepEqual(of("Shop cart is slow"), ["Shop/Basket", "words"], "where the whole part is named, a smaller one of it may be too");
});

test("an item that names no part is sorted by what else it says, and by nothing when that is nothing", () => {
  assert.deepEqual(of("It is slow", "See probe.ts."), ["Kitchen/Oven", "files"], "a bare name that fits one file");
  assert.deepEqual(of("It is slow", "See shop/main.ts."), ["Shop", "files"]);
  assert.deepEqual(of("The temperature is wrong"), ["Kitchen/Oven", "words"]);
  assert.deepEqual(of("It is slow", "", { changed: ["office/invoice.ts"] }), ["Back office", "files"]);
  assert.deepEqual(of("It is slow", "Somewhere."), [null, null]);
  const both = places.of({ title: "Shop: pay by invoice", text: "", said: places.read("shop/lib/basket-pay.ts, office/invoice.ts and kitchen/oven/probe.ts") });
  assert.deepEqual(both, { at: "Shop/Checkout", by: "files", also: ["Back office", "Kitchen/Oven"] }, "the others that its files are in are named beside it");
});

test("what a strong sign says is not overruled by a weaker one, and files count by their whole part first", () => {
  assert.deepEqual(of("It is slow", "See shop/main.ts. The temperature. The temperature."), ["Shop", "files"], "the words of the text are of another part");
  assert.deepEqual(places.ofFiles(["shop/main.ts", "shop/start.ts", "office/invoice.ts"]), ["Shop", "Back office"]);
  assert.deepEqual(places.ofFiles(["office/invoice.ts", "shop/lib/find.ts", "shop/lib/basket.ts", "shop/main.ts"]), ["Shop/Search", "Shop/Basket", "Shop", "Back office"]);
});

test("the address of a page counts wherever it stands when no line is known to name it", () => {
  const { routes: _, ...rest } = LAYOUT, own = new Places({ ...rest, parts: [...rest.parts, { name: "Start", routes: ["/"] }] }), at = (title: string, text = ""): unknown[] => { const o = own.of({ title, text, said: own.read(text) }); return [o.at, o.by]; };
  for (const text of ["It fails on /basket/pay.", "https://shop.example/basket/pay?x=1 is slow", "Page: /basket/pay"]) assert.deepEqual(at("It is slow", text), ["Shop/Checkout", "route"], text);
  assert.deepEqual(at("/basket is slow", "It was not when I came from /basket/pay."), ["Shop/Basket", "route"], "the title goes first");
  assert.deepEqual(at("It is slow", "From /basket to /basket/pay."), [null, null], "two pages say nothing");
  assert.deepEqual(at("It is slow", "See /elsewhere."), [null, null], "the first page is not all of them");
  assert.deepEqual(of("Shop: it is slow", "Page: /basket/pay."), ["Shop/Checkout", "route"], "a full stop is no part of an address");
});

test("files that are only read, tests and documents say where it is only when nothing else does", () => {
  assert.deepEqual(places.read("Change shop/lib/find.ts.\n\nOnly read: office/invoice.ts\nkitchen/oven/probe.ts\n\nAnd shop/main.ts.").files, ["shop/lib/find.ts", "shop/main.ts"]);
  assert.deepEqual(places.ofFiles(["test/basket.test.ts", "docs/oven.md", "office/invoice.ts"]), ["Back office"]);
  assert.deepEqual(places.ofFiles(["test/basket.test.ts"]), ["Shop/Basket"], "where no path fits, the words in it say where");
  assert.deepEqual(places.ofFiles(["shop/lib/find.ts", "shop/lib/basket.ts"], ["shop/lib/basket-pay.ts"]), ["Shop/Checkout", "Shop/Search", "Shop/Basket"], "what was changed counts for more than what is only named");
});

test("a path begins at any folder, and at the root with a slash in front", () => {
  assert.equal(places.ofFile("apps/web/lib/basket/store.ts"), "Shop/Basket");
  assert.equal(places.ofFile("apps/web/office/index.ts"), null, "/office/ is the folder at the root");
  assert.equal(places.ofFile("shop/temperature/search-all.ts"), "Shop/Search", "in a whole part the words of the path say which smaller one, and only one of that part");
});

test("what is wrong with a list of parts is said, all of it at once", () => {
  assert.deepEqual(layoutProblems({ parts: [] }), ["parts is not a list with something in it"]);
  const bad = { colour: 1, routes: "", parts: [{ name: "A/B" }, { name: "Shop", paths: "x", parts: [{ name: "x" }, { name: "x" }, { name: "y", parts: [] }] }, { name: "Shop", size: 3 }] };
  assert.deepEqual(layoutProblems(bad), ["colour is not a setting", "routes is not text", "A/B needs a name with no slash in it", "Shop: paths is not a list of texts", "y: parts is not a setting", "x is in Shop twice", "Shop: size is not a setting", "Shop is there twice"]);
  const file = join(mkdtempSync(join(tmpdir(), "places-")), "map.json");
  writeFileSync(file, JSON.stringify(bad));
  assert.throws(() => readLayout(file), /map\.json:\ncolour is not a setting\n/);
});

const parts = (files: string[]): string[] => fromFolders(files).parts.map((p) => [p.name, ...(p.parts ?? []).map((s) => s.name)].join(" "));

test("a project names the file with its list of parts, and a wrong one is said with its name", () => {
  const dir = mkdtempSync(join(tmpdir(), "map-setting-")), read = (map?: unknown): Layout | null => (writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "r", work: "w", map })), readProject(join(dir, "harness.json")).map);
  writeFileSync(join(dir, "parts.json"), JSON.stringify(LAYOUT)), writeFileSync(join(dir, "half.json"), '{ "parts": ['), writeFileSync(join(dir, "wrong.json"), '{ "parts": "Shop" }');
  assert.deepEqual([read(), read("parts.json")], [null, LAYOUT]);
  for (const [map, says] of [[["parts.json"], /map is not the name of a file/], ["none.json", /none\.json/], ["half.json", /half\.json: /], ["wrong.json", /wrong\.json:/]] as const) assert.throws(() => read(map), says);
});

test("without a list the folders of the code are the parts", () => {
  assert.deepEqual(parts(["src/orders/list.ts", "src/orders/new/form.ts", "src/stockRoom/count.ts", "package.json"]), ["Orders New", "Stock room"], "src holds all of it, so it says nothing");
  assert.deepEqual(parts(["api/a/x.ts", "web/b/y.ts", "web/b/z.ts", "docs/a.md", "web/b/y.test.ts"]), ["API A", "Web B"], "documents and tests count for nothing");
  const odd = ["app/0c2f7e9a-1b2c-4d3e-8f90-a1b2c3d4e5f6/a.ts", "app/cart/a.ts", "web/x.ts", ".github/workflows/ci.yml"];
  assert.deepEqual(parts(odd), ["App Cart", "Web"], "no part goes by an id, and settings are none");
  assert.deepEqual(parts([...odd, ...Array.from({ length: 24 }, (_, i) => `${i < 12 ? "web" : ".github/scripts"}/${i}.ts`)]), ["App Cart", "Web", "Github Workflows Scripts"], "a folder of settings is a part when much of the code is in it");
  const own = new Places(fromFolders(["src/app/cart/page.tsx", "src/app/menu/page.tsx", "src/app/layout.tsx", "src/lib/tax.ts", "server/cart/total.ts"]), []);
  assert.deepEqual(own.of({ title: "fix(cart): the total is wrong", text: "", said: own.read("src/app/cart/page.tsx") }), { at: "Cart", by: "title", also: [] });
});

test("files that lie in no folder of their own are parts by their names", () => {
  assert.deepEqual(parts(["src/Cart.vue", "src/Checkout.vue", "src/main.js", "src/Menu.vue", "src/assets/a.css"]), ["Assets", "Cart", "Checkout", "Menu", "Src"], "and what is left is in the folder's part");
  assert.deepEqual(parts(["index.js", "parse.js", "format.js", "test.js", "package.json", "README.md"]), ["Parse", "Format"]);
  assert.deepEqual(parts(["README.md", "handbook/hiring.md", "handbook/holidays.md", "policies/privacy.md", "logo.png"]), ["Handbook Hiring Holidays", "Policies"], "with hardly any code the documents are what it is about");
  assert.deepEqual(parts(["orders/refund.py", "orders/receipt.py", "orders/test_tax.py", "spec/models/cart_spec.rb", "ios/MyAppTests/CartTests.swift", "ios/cart/basket.swift", "orders/stock_test.go"]), ["Orders Refund Receipt", "iOS Cart"], "tests are known by the customs of other languages too");
});

/** A shop whose code lies in a folder for each kind of code. */
const SHOP = ["models/order.rb", "models/user.rb", "models/cart.rb", "controllers/orders_controller.rb", "controllers/users_controller.rb", "controllers/carts_controller.rb", "controllers/admin/reports_controller.rb", "views/orders/show.html.erb", "views/carts/show.html.erb", "views/layouts/application.html.erb", "mailers/order_mailer.rb", "mailers/invoice_mailer.rb"].map((f) => `app/${f}`);

test("what runs through several kinds of code is a part, with those as its smaller ones", () => {
  assert.deepEqual(parts(SHOP), ["Orders Models Controllers Views Mailers", "Users Models Controllers", "Carts Models Controllers Views", "Controllers Admin", "Views Layouts", "Mailers Invoice"]);
  assert.deepEqual(parts(["api/orders/a.ts", "web/orders/b.ts", "web/menu/c.ts"]), ["API Orders", "Web Orders Menu"], "one alone may be by chance");
});

test("where nobody named the parts, a title is about the first thing it names, be it a folder or a file", () => {
  const files = [...SHOP, "ios/login/View.swift", "github/hook.rb", "web/billing/invoice-table.tsx", "web/billing/plan.tsx", "web/nav/sidebar.tsx"], own = new Places(fromFolders(files), files), at = (title: string, text = "", labels: string[] = []): string | null => own.of({ title, text, said: own.read(text), labels }).at;
  assert.deepEqual(["Order is not sent", "The carts forget what is in them", "Invoice table shows no tax", "Sidebar covers the cart"].map((t) => at(t)), ["Orders", "Carts", "Web/Billing", "Web/Nav"]);
  assert.deepEqual([at("iOS: it crashes"), at("[iOS] it crashes"), at("It crashes", "", ["platform: iOS"]), at("GitHub sends nothing")], ["iOS", "iOS", "iOS", "Github"], "names with capitals inside");
  assert.deepEqual(["Show an error when the app is down", "The page is slow", "Add dark mode"].map((t) => at(t)), [null, null, null], "everyday words are no folders");
  assert.equal(at("It is slow", "Orders. Orders. Open the app. Open the app."), null, "and its text says nothing either");
});
