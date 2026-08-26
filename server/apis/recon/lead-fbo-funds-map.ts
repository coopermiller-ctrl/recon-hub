import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const FundsMapRowSchema = z.object({
  SOURCE: z.string(),
  PARTNER_BUCKET: z.string(),
  ACCOUNT: z.string(),
  CURRENCY: z.string(),
  BALANCE: z.coerce.number().nullable(),
  AS_OF_DATE: z.string().nullable(),
});

export default api({
  name: "LeadFboFundsMap",
  description: "Lead FBO funds map — CKO and Stripe sources (ledger split out)",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    rows: z.array(FundsMapRowSchema),
  }),
  async run(ctx) {
    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `WITH
stripe_day AS (
    SELECT MAX(report_date::DATE) AS rpt_day
    FROM external_data.stripe_reports.ending_balance_reconciliation_itemized_4
    WHERE report_date::DATE <= CURRENT_DATE - 1
),
stripe AS (
    SELECT 'STRIPE' AS source, 'COMPANY_WIDE' AS partner_bucket,
           'Stripe platform balance (not partner-split)' AS account,
           UPPER(s.currency) AS currency,
           ROUND(SUM(s.net), 2) AS balance,
           (SELECT rpt_day FROM stripe_day) AS as_of_date
    FROM external_data.stripe_reports.ending_balance_reconciliation_itemized_4 s
    WHERE s.report_date::DATE = (SELECT rpt_day FROM stripe_day)
    GROUP BY UPPER(s.currency)
),
cko AS (
    SELECT 'CKO' AS source,
           CASE WHEN object:currency_account_name::STRING ILIKE 'Lead%'   THEN 'LEAD'
                WHEN object:currency_account_name::STRING ILIKE 'Column%' THEN 'COLUMN'
                ELSE 'UNMAPPED' END AS partner_bucket,
           object:currency_account_name::STRING AS account,
           object:holding_currency::STRING AS currency,
           ROUND(object:closing_available_balance::NUMBER(18,2)
               + object:closing_pending_balance::NUMBER(18,2), 2) AS balance,
           object:reporting_end_date::DATE AS as_of_date
    FROM external_data.checkout.balance
    WHERE object:description::STRING = 'Balances & Payouts'
    QUALIFY ROW_NUMBER() OVER (PARTITION BY object:currency_account_id::STRING
                               ORDER BY object:reporting_end_date::DATE DESC) = 1
)
SELECT * FROM stripe
UNION ALL SELECT * FROM cko
ORDER BY partner_bucket, balance DESC`,
      FundsMapRowSchema,
      [],
      { label: "Lead FBO Funds Map (all sources)" }
    );
    return { rows };
  },
});
