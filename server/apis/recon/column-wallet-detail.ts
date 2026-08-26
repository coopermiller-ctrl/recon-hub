import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

// Whitelist of sortable columns → SQL expression (never interpolate user strings)
const SORT_WHITELIST: Record<string, { account: string; customer: string }> = {
  variance: { account: "abs(variance)", customer: "sort_key" },
  variance_age: { account: "variance_age_days", customer: "max(variance_age_days)" },
  column_available: { account: "column_available", customer: "sum(column_available)" },
  ledger_available: { account: "ledger_snapshot", customer: "sum(ledger_snapshot)" },
  overdraft_amount: { account: "overdraft_amount_asof", customer: "sum(iff(in_overdraft_asof, overdraft_amount_asof, 0))" },
};

const TIEBREAKER_ACCOUNT = ", bank_account_id";
const TIEBREAKER_CUSTOMER = ", customer_public_id nulls last";

// Schema for account-level rows
const AccountRowSchema = z.object({
  SNAPSHOT_DATE: z.string().nullable(),
  BANK_ACCOUNT_ID: z.string().nullable(),
  CUSTOMER_PUBLIC_ID: z.string().nullable(),
  CUSTOMER_ID: z.coerce.string().nullable(),
  CURRENTLY_ONBOARDED: z.any(),
  BANK_ACCOUNT_STATUS: z.string().nullable(),
  COLUMN_AVAILABLE: z.coerce.number().nullable(),
  COLUMN_LOCKED: z.coerce.number().nullable(),
  LEDGER_SNAPSHOT: z.coerce.number().nullable(),
  LEDGER_LIVE: z.coerce.number().nullable(),
  VARIANCE: z.coerce.number().nullable(),
  IN_OVERDRAFT_ASOF: z.any(),
  OVERDRAFT_AMOUNT_ASOF: z.coerce.number().nullable(),
  IN_OVERDRAFT_LIVE: z.any(),
  OVERDRAFT_AMOUNT_LIVE: z.coerce.number().nullable(),
  RECON_STATUS: z.string(),
  VARIANCE_AGE_DAYS: z.coerce.number().nullable(),
});

// Schema for customer-level rows (grouped)
const CustomerRowSchema = z.object({
  CUSTOMER_PUBLIC_ID: z.string().nullable(),
  ACCOUNT_COUNT: z.coerce.number(),
  COLUMN_AVAILABLE: z.coerce.number().nullable(),
  LEDGER_SNAPSHOT: z.coerce.number().nullable(),
  LEDGER_LIVE: z.coerce.number().nullable(),
  VARIANCE: z.coerce.number().nullable(),
  WORST_STATUS: z.string(),
  IN_OVERDRAFT: z.any(),
  OVERDRAFT_AMOUNT: z.coerce.number().nullable(),
  CURRENTLY_ONBOARDED: z.any(),
  VARIANCE_AGE_DAYS: z.coerce.number().nullable(),
});

export default api({
  name: "ColumnWalletDetail",
  description: "Column Wallet detail with CDC point-in-time, variance age, server-side sort/filter/pagination",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({
    customerPublicId: z.string().nullable(),
    overdraftOnly: z.boolean(),
    materialityMin: z.number(),
    statuses: z.array(z.string()),
    groupByCustomer: z.boolean(),
    offset: z.number(),
    pageSize: z.number(),
    sortBy: z.string().nullable(), // key from SORT_WHITELIST
    sortDir: z.enum(["asc", "desc"]).nullable(),
    minAgeDays: z.number().nullable(),
  }),
  output: z.object({
    rows: z.array(z.any()),
    totalCount: z.number(),
  }),
  async run(ctx, { customerPublicId, overdraftOnly, materialityMin, statuses, groupByCustomer, offset, pageSize, sortBy, sortDir, minAgeDays }) {
    // Build dynamic WHERE clause with positional params (Snowflake uses ?)
    const params: (string | number)[] = [];
    const conditions: string[] = [];

    let whereClause: string;
    if (customerPublicId) {
      params.push(customerPublicId);
      whereClause = `where customer_public_id = ?`;
    } else {
      if (statuses.length > 0) {
        const placeholders = statuses.map((s) => {
          params.push(s);
          return "?";
        });
        conditions.push(`recon_status in (${placeholders.join(",")})`);
      } else {
        conditions.push(`recon_status not in ('MATCHED','DUST_UNDER_1')`);
      }

      if (materialityMin > 0) {
        params.push(materialityMin);
        conditions.push(`abs(variance) >= ?`);
      }

      if (overdraftOnly) {
        conditions.push(`in_overdraft_asof = true`);
      }

      if (minAgeDays != null && minAgeDays > 0) {
        params.push(minAgeDays);
        conditions.push(`variance_age_days >= ?`);
      }

      whereClause = conditions.length > 0
        ? `where ${conditions.join(" and ")}`
        : "";
    }

    // Append pagination params
    params.push(pageSize, offset);

    // Resolve sort expression from whitelist
    const resolvedSort = sortBy && SORT_WHITELIST[sortBy]
      ? SORT_WHITELIST[sortBy]
      : SORT_WHITELIST.variance;
    const direction = sortDir === "asc" ? "asc" : "desc";

    // The CTE block: shared across account/customer modes
    const cteBlock = `with
latest_snapshot as (
    select max(regexp_substr(s3_file_name, '\\\\d{4}-\\\\d{2}-\\\\d{2}')) as snapshot_date
    from external_data.column_bank.bank_account_summary
),
column_balances as (
    select bas.bank_account_id,
           bas.available_balance_close as column_available_cents,
           bas.locked_balance_close    as column_locked_cents,
           bas.bank_account_status
    from external_data.column_bank.bank_account_summary bas
    join latest_snapshot ls on bas.s3_file_name like '%' || ls.snapshot_date || '%'
    where bas.entity_type       = 'person'
      and bas.bank_account_type = 'checking'
),
bridge as (
    select ba.column_bank_account_id,
           c.id                         as customer_id,
           c.customer_public_id,
           (fp.customer_id is not null) as currently_onboarded
    from flex2_backend_shared."COLUMN".bank_accounts ba
    join flex2_backend_shared."COLUMN".entities e
      on e.id = ba.entity_id
    join flex2_backend_shared.identity.customer c
      on c.customer_public_id = e.identity_public_id
    left join flex2_backend_shared.identity.financial_partner fp
      on fp.customer_id = c.id and fp.fp_type_id = 3 and fp.historical = 0
    qualify row_number() over (partition by ba.column_bank_account_id
                               order by fp.customer_id is not null desc, c.id) = 1
),
overdraft_asof as (
    select we.object:data:bank_account_id::string as bank_account_id,
           sum(iff(we.object:type::string = 'account.overdraft_released', -1, 1)
               * we.object:data:overdraft_amount:cents::bigint) as net_overdraft_cents
    from external_data.column_bank.webhook_events we
    cross join latest_snapshot ls
    where we.object:type::string in ('account.overdrafted','account.overdraft_released')
      and we.object:created_at::date between '2025-12-27' and ls.snapshot_date::date
    group by 1
),
overdraft_live as (
    select we.object:data:bank_account_id::string as bank_account_id,
           sum(iff(we.object:type::string = 'account.overdraft_released', -1, 1)
               * we.object:data:overdraft_amount:cents::bigint) as net_overdraft_cents
    from external_data.column_bank.webhook_events we
    where we.object:type::string in ('account.overdrafted','account.overdraft_released')
      and we.object:created_at::date >= '2025-12-27'
    group by 1
),
accounts as (
    select coalesce(cb.bank_account_id, b.column_bank_account_id) as bank_account_id,
           b.customer_id, b.customer_public_id, b.currently_onboarded,
           cb.bank_account_status,
           cb.column_available_cents, cb.column_locked_cents,
           (cb.bank_account_id is not null) as in_snapshot,
           (b.customer_id      is not null) as has_customer
    from column_balances cb
    full outer join bridge b on b.column_bank_account_id = cb.bank_account_id
),
snapshot_midnight as (
    select (snapshot_date || ' 00:00:00')::timestamp_ntz as ts
    from latest_snapshot
),
detail as (
    select
        (select snapshot_date from latest_snapshot) as snapshot_date,
        a.bank_account_id,
        a.customer_public_id,
        a.customer_id,
        a.currently_onboarded,
        a.bank_account_status,
        round(coalesce(a.column_available_cents,0) / 100.0, 2) as column_available,
        round(coalesce(a.column_locked_cents,0)    / 100.0, 2) as column_locked,
        round(coalesce(cdc.available_balance,0)    / 100.0, 2) as ledger_snapshot,
        round(coalesce(l.available_balance,0)      / 100.0, 2) as ledger_live,
        round((coalesce(cdc.available_balance,0)
               - coalesce(a.column_available_cents,0)) / 100.0, 2) as variance,
        (coalesce(oa.net_overdraft_cents,0) > 0)               as in_overdraft_asof,
        round(iff(coalesce(oa.net_overdraft_cents,0) > 0,
                  oa.net_overdraft_cents, 0) / 100.0, 2)       as overdraft_amount_asof,
        (coalesce(ol.net_overdraft_cents,0) > 0)               as in_overdraft_live,
        round(iff(coalesce(ol.net_overdraft_cents,0) > 0,
                  ol.net_overdraft_cents, 0) / 100.0, 2)       as overdraft_amount_live,
        case
          when not a.has_customer then 'COLUMN_ONLY_NO_CUSTOMER'
          when not a.in_snapshot  then 'NOT_IN_SNAPSHOT'
          when coalesce(cdc.available_balance,0) = coalesce(a.column_available_cents,0)
               then 'MATCHED'
          when abs(coalesce(cdc.available_balance,0)
                   - coalesce(a.column_available_cents,0)) < 100
               then 'DUST_UNDER_1'
          when coalesce(a.column_available_cents,0) > 0
               and coalesce(cdc.available_balance,0) = 0
               then 'COLUMN_FLOAT_LEDGER_ZERO'
          when coalesce(a.column_available_cents,0) < 0
               and coalesce(cdc.available_balance,0) = 0
               then 'COLUMN_OVERDRAWN_LEDGER_ZERO'
          when coalesce(a.column_available_cents,0) = 0
               and coalesce(cdc.available_balance,0) <> 0
               then 'LEDGER_ONLY_BALANCE'
          else 'VARIANCE'
        end as recon_status
    from accounts a
    cross join snapshot_midnight sm
    left join flex2_backend_shared.ledger.wallet_balance_cdc cdc
      on cdc.customer_id = a.customer_id
      and cdc._scd_valid_from <= sm.ts
      and (cdc._scd_valid_to > sm.ts or cdc._scd_valid_to is null)
    left join flex2_backend_shared.ledger.wallet_balance l on l.customer_id = a.customer_id
    left join overdraft_asof oa on oa.bank_account_id = a.bank_account_id
    left join overdraft_live ol on ol.bank_account_id = a.bank_account_id
),
-- Variance age (lightweight): count consecutive days where Column balance >= $1
-- Uses only bank_account_summary (no CDC lookback), fast for inline execution
exception_accounts as (
    select bank_account_id
    from detail
    where recon_status not in ('MATCHED', 'DUST_UNDER_1')
      and bank_account_id is not null
),
daily_balance as (
    select bas.bank_account_id,
           regexp_substr(bas.s3_file_name, '\\\\d{4}-\\\\d{2}-\\\\d{2}') as snap_date,
           abs(coalesce(bas.available_balance_close, 0)) as abs_balance,
           row_number() over (partition by bas.bank_account_id
                              order by regexp_substr(bas.s3_file_name, '\\\\d{4}-\\\\d{2}-\\\\d{2}') desc) as rn
    from external_data.column_bank.bank_account_summary bas
    join latest_snapshot ls on true
    where bas.bank_account_id in (select bank_account_id from exception_accounts)
      and regexp_substr(bas.s3_file_name, '\\\\d{4}-\\\\d{2}-\\\\d{2}')
          between dateadd(day, -60, ls.snapshot_date::date)::varchar and ls.snapshot_date
      and bas.entity_type = 'person'
      and bas.bank_account_type = 'checking'
),
first_break as (
    select bank_account_id,
           min(case when abs_balance < 100 then rn end) as break_at
    from daily_balance
    group by bank_account_id
),
age_computed as (
    select ea.bank_account_id,
           least(coalesce(fb.break_at - 1,
                          (select count(distinct snap_date) from daily_balance db
                           where db.bank_account_id = ea.bank_account_id)), 60) as variance_age_days
    from exception_accounts ea
    left join first_break fb on fb.bank_account_id = ea.bank_account_id
),
detail_with_age as (
    select d.*, coalesce(ac.variance_age_days, 0) as variance_age_days
    from detail d
    left join age_computed ac on ac.bank_account_id = d.bank_account_id
)`;

    if (groupByCustomer) {
      const orderExpr = resolvedSort.customer;
      const sql = `${cteBlock},
filtered as (
    select * from detail_with_age ${whereClause}
)
select
    customer_public_id,
    count(*) as account_count,
    round(sum(column_available), 2) as column_available,
    round(sum(ledger_snapshot), 2) as ledger_snapshot,
    round(sum(ledger_live), 2) as ledger_live,
    round(sum(variance), 2) as variance,
    max_by(recon_status, case recon_status
      when 'VARIANCE' then 6
      when 'LEDGER_ONLY_BALANCE' then 5
      when 'COLUMN_ONLY_NO_CUSTOMER' then 5
      when 'COLUMN_OVERDRAWN_LEDGER_ZERO' then 4
      when 'NOT_IN_SNAPSHOT' then 3
      when 'COLUMN_FLOAT_LEDGER_ZERO' then 2
      else 0
    end) as worst_status,
    max(in_overdraft_asof::int)::boolean as in_overdraft,
    round(sum(iff(in_overdraft_asof, overdraft_amount_asof, 0)), 2) as overdraft_amount,
    min(currently_onboarded::int)::boolean as currently_onboarded,
    max(variance_age_days) as variance_age_days,
    abs(round(sum(variance), 2)) as sort_key
from filtered
group by customer_public_id
order by ${orderExpr} ${direction}${TIEBREAKER_CUSTOMER}
limit ? offset ?`;

      const rows = await ctx.integrations.snowflake_sso_v2.query(
        sql,
        CustomerRowSchema,
        params,
        { label: "Column Wallet customer rollup page" }
      );
      return { rows, totalCount: -1 };
    } else {
      const orderExpr = resolvedSort.account;
      const sql = `${cteBlock}
select snapshot_date, bank_account_id, customer_public_id, customer_id,
       currently_onboarded, bank_account_status, column_available, column_locked,
       ledger_snapshot, ledger_live, variance, in_overdraft_asof, overdraft_amount_asof,
       in_overdraft_live, overdraft_amount_live, recon_status, variance_age_days
from detail_with_age
${whereClause}
order by ${orderExpr} ${direction}${TIEBREAKER_ACCOUNT}
limit ? offset ?`;

      const rows = await ctx.integrations.snowflake_sso_v2.query(
        sql,
        AccountRowSchema,
        params,
        { label: "Column Wallet account detail page" }
      );
      return { rows, totalCount: -1 };
    }
  },
});
