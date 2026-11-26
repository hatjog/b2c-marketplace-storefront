// Generator fixtury medusa-cart-totals.json (review 6.4 R-2): realne totals z
// `decorateCartTotals` @medusajs/utils (backend). Uruchomienie z GP/backend:
//   node <ta ścieżka> $PWD/node_modules/@medusajs/utils > medusa-cart-totals.json
// Wyjście to JSON.stringify(decorateCartTotals(cart)) — kształt, jaki Store API serializuje.
const { decorateCartTotals } = require(process.argv[2]);
function cart(qty, inclusive){
 return { id:'cart_01STORY64', currency_code:'pln',
  items:[{ id:'cali_01STORY64', product_title:'Voucher SPA', variant_id:'variant_01STORY64', variant:{id:'variant_01STORY64'},
   quantity:qty, unit_price: inclusive?12300:10000, is_tax_inclusive:inclusive,
   tax_lines:[{rate:23, code:'PL23'}], adjustments:[] }], shipping_methods:[] };
}
const out={};
for (const [k,inc] of [['tax_inclusive',true],['tax_exclusive_with_address',false]]) for (const q of [1,2])
  out[`${k}_qty${q}`]=JSON.parse(JSON.stringify(decorateCartTotals(cart(q,inc))));
console.log(JSON.stringify(out,null,1));
