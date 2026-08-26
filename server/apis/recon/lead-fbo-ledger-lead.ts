import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const LedgerLeadSchema = z.object({
  SOURCE: z.string(),
  PARTNER_BUCKET: z.string(),
  ACCOUNT: z.string(),
  CURRENCY: z.string(),
  BALANCE: z.coerce.number().nullable(),
  AS_OF_DATE: z.string().nullable(),
});

export default api({
  name: "LeadFboLedgerLead",
  description: "Lead customer wallet balance (owed to customers) — slow query, cached 24h",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    rows: z.array(LedgerLeadSchema),
  }),
  async run(ctx) {
    const rows = await ctx.integrations.snowflake_sso_v2.query(
      `SELECT
         'LEDGER' AS source,
         'LEAD' AS partner_bucket,
         'Lead customer wallets (owed to customers)' AS account,
         'USD' AS currency,
         ROUND(SUM(wb.available_balance) / 100.0, 2) AS balance,
         CURRENT_TIMESTAMP::DATE AS as_of_date
       FROM flex2_backend_shared.ledger.wallet_balance wb
       WHERE wb.customer_id IN (
         SELECT customer_id
         FROM flex2_backend_shared.identity.financial_partner
         WHERE fp_type_id = 2 AND historical = 0
       )`,
      LedgerLeadSchema,
      [],
      { label: "Lead FBO Ledger balance (owed to customers)" }
    );
    return { rows };
  },
});
