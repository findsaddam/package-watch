# Reader output (one JSON file per operator)

Each reader (`readers/<operator>.mjs`) exports `async function read(ctx)` and returns:

```js
{
  operator: 'mobily',            // Saudi Arabia: 'stc' | 'mobily' | 'zain'
                                 // Kuwait: 'stc-kuwait' | 'ooredoo-kuwait' | 'virgin-mobile-kuwait' | 'zain-kuwait'
  country: 'sa',                 // 'sa' or 'kw'
  read_at: '2026-12-14T05:00:00Z',
  sections: [                    // every catalogue section the reader tried
    { name: 'prepaid-voice', ok: true, count: 14, error: null }
  ],
  offers: [ Offer, ... ]
}
```

A section with `ok: false` means "could not read it today". The website then changes
nothing for the offers of that section (no updates, no archiving).
Never guess: if a value cannot be read, leave the field out.

## Offer

| field | type | meaning |
|---|---|---|
| `key` | string | Stable id that does not change from day to day. Use the operator's own id: `pid:<STC productId>`, `url:<path of the official detail page>`, `roam:<code or catalogue id>`. |
| `section` | string | Section name from `sections`. |
| `name` | string | The operator's English name, as shown. |
| `url` | string | Official page a visitor can open for this offer. |
| `category` | string | One of `data`, `calls`, `sms`, `combo`, `roaming`, `home-internet`, `fiber`, `mobile-wifi`. |
| `plan_type` | string | `prepaid` or `postpaid`. |
| `price` | number | Regular price in SAR **including VAT**, exactly as the operator shows it. |
| `promo_price` | number | Optional. Discounted price while an offer runs. |
| `promo` | string | Optional. The operator's own offer sentence(s), e.g. "SAR 172.5 for the first 3 months … valid until 11 December 2026". Empty or missing = no offer. |
| `validity_days` | number | Optional. 1, 7, 28, 30, 90 … (monthly postpaid: leave out). |
| `validity_label` | string | Optional. As shown: "4 weeks", "30 days", "Monthly". |
| `data_gb` | number \| `"unl"` | Optional. Base general data in GB (MB / 1024). |
| `data_bonus_gb` | number | Optional. Bonus general data shown as "+X GB". |
| `social_gb` | number \| `"unl"` | Optional. Social-media data. |
| `social_bonus_gb` | number | Optional. |
| `minutes` | number \| `"unl"` | Optional. Local minutes (or flex/units as shown). |
| `sms` | number \| `"unl"` | Optional. |
| `down_mbps`, `up_mbps` | number | Optional. Home internet speeds. |
| `contract_months` | number | Optional. |
| `code` | string | Optional. Subscribe code exactly as shown, e.g. `"30 to 1100"`. |
| `stop_code` | string | Optional. Stop / cancel code, e.g. `"030 to 1100"`. |
| `setup_fee` | number | Optional. One-time fee in SAR incl. VAT. |
| `benefits` | string[] | Short benefit lines as shown (used to describe a new package). |
| `terms` | string[] | Terms & conditions lines as shown (used for a new package's terms). |

Rules:
- Same offer, same `key`, every day. Do not put dates, prices or positions into keys.
- Numbers are numbers (`34.5`, not `"34.50"`), GB not MB.
- Values are what the operator shows. The website keeps its own conventions and only
  reacts when one of these values changes from the previous day.

## Kuwait (`country: 'kw'`)

- Reader file names match the operator: `readers/stc-kuwait.mjs`, `readers/ooredoo-kuwait.mjs`, …
- `price` is in KWD exactly as shown (up to 3 decimals: `12.75`, `64.8`). Kuwait has no VAT.
- `regular_price` (optional, number): the price before a discount the operator shows next to it,
  e.g. a 3-month prepaid plan "KD 12.75 instead of KD 15".
- Multi-month prepaid plans paid upfront: `price` = total paid; `validity_label` as shown ("3 months").
- `renewal_price` (optional, number): the renewal price when the operator shows a different one.
- `setup_fee` in KWD.
