import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

export default api({
  name: "StripeFreshness",
  description: "Checks latest loaded Stripe payout report date",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    latestDate: z.string().nullable(),
  }),
  async run(ctx) {
    const result = await ctx.integrations.snowflake_sso_v2.query(
      `SELECT max(charge_created_utc::date) as LATEST_DATE
       FROM external_data.stripe_reports.payout_reconciliation_itemized_7
       WHERE reporting_category = 'charge'
         AND charge_created_utc::date >= dateadd(day, -10, current_date)`,
      z.object({ LATEST_DATE: z.string().nullable() }),
      [],
      { label: "Check latest Stripe report date" }
    );
    return { latestDate: result[0]?.LATEST_DATE ?? null };
  },
});
