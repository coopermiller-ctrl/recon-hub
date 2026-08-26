import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

export default api({
  name: "CkoFreshness",
  description: "Checks latest loaded CKO financial actions report date",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({}),
  output: z.object({
    latestDate: z.string().nullable(),
  }),
  async run(ctx) {
    const result = await ctx.integrations.snowflake_sso_v2.query(
      `SELECT max(object:processed_on::date) as LATEST_DATE
       FROM external_data.checkout.financial_actions
       WHERE object:action_type::string = 'Capture'
         AND object:response_code::string = '10000'
         AND object:processed_on::date >= dateadd(day, -10, current_date)`,
      z.object({ LATEST_DATE: z.string().nullable() }),
      [],
      { label: "Check latest CKO report date" }
    );
    return { latestDate: result[0]?.LATEST_DATE ?? null };
  },
});
