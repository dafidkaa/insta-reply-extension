# Attributing outcomes to replies

Set a brand's website to an HTTPS address. On each conversation, use **Copy tracked website link**. Its `utm_content` parameter identifies that conversation. Save the account label on the same conversation for the account breakdown. Reported outcomes follow the label if it changes.

In your analytics or order system, group outcomes by that ID and export **cumulative totals**. Choose an attribution rule there, including how to handle repeat visits, refunds and multiple channels. Counting the same order against several replies inflates revenue. ReplyDesk cannot independently verify visits, sales or causal impact.

## Import

1. In **Analytics**, choose **Import CSV**. Download the template to see the first 2,000 conversation IDs in score order. Another option is to use the ID under each conversation's reported outcomes.
2. Use a UTF-8 comma-separated file with one row per ID. Include `utm_content` and at least one of `engagement`, `responses`, `visits`, `conversions`, `revenue`, `ai_cost`, `api_cost`. Remove all other columns, including personal data.
3. Enter nonnegative whole counts or USD totals with up to four decimal places. Omit currency symbols and thousands separators. Leave cells blank to preserve existing values. A zero is an explicit value. The word `manual` restores the saved manual value for that metric.
4. Choose a file or paste the CSV. **Preview changes** shows before and after totals for affected cells only. Expand individual changes to check the IDs and attribution source. **Apply changes** updates all validated rows in one database transaction. Correct an incorrect value by importing a revised lifetime total.

Example with fictional IDs, which must be replaced with this brand's own IDs.

```csv
utm_content,visits,conversions,revenue,api_cost
f123456789ab4def8123456789abcdef,90,3,179.50,0.125
e123456789ab4def8123456789abcdef,8,0,0,
```

Files are limited to 500 KB and 2,000 rows. IDs are 32 lowercase hexadecimal characters. Duplicate IDs, unexpected columns or invalid values reject the whole file. Every changed row must reference a conversation in the selected brand. The dashboard retains metric values, update times and activity entries. It does not retain the CSV.

## Reading the numbers

Each imported metric replaces the corresponding manual total in analytics until you restore manual attribution. Other metrics keep their existing sources. Reimporting unchanged totals has no effect. Editing manual fields preserves imported values. The Analytics page separates imported and manual contributions before showing combined results by platform, topic and account. A missing account appears as Unassigned. Cost per lead and ROI use attributed USD spend, excluding staff time, electricity and hardware. Metrics begin at zero, so a zero total alone cannot establish that measurement took place.

## API

Send an authenticated JSON POST to `/api/brands/{id}/outcomes` with a `csv` string. The preview returns `rows`, `changes`, `summary` and a `token`. POST the same `csv` and the token as `confirm` to apply the preview. The response includes `updated`, the changed conversation count. A stale preview with outstanding changes returns HTTP 400. Preview again before applying. Repeating an already applied batch returns zero updates. The preview token does not grant authorization.
