import { api, z, snowflake } from "@superblocksteam/sdk-api";

const SNOWFLAKE_SSO_V2 = "d38ee94a-4e93-46f5-ab44-c65a99b3aea5";

const CountSchema = z.object({ COUNT: z.coerce.number() });

export default api({
  name: "ColumnWalletDetailCount",
  description: "Returns total row count for Column Wallet detail with same CDC-based filters",
  integrations: {
    snowflake_sso_v2: snowflake(SNOWFLAKE_SSO_V2),
  },
  input: z.object({
    customerPublicId: z.string().nullable(),
    overdraftOnly: z.boolean(),
    materialityMin: z.number(),
    statuses: z.array(z.string()),
    groupByCustomer: z.boolean(),
    minAgeDays: z.number().nullable(),
  }),
  output: z.object({
    count: z.number(),
  }),
  async run(ctx, { customerPublicId, overdraftOnly, materialityMin, statuses, groupByCustomer, minAgeDays }) {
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

    let sql: string;
    if (groupByCustomer) {
      sql = `${cteBlock}
select count(*) as count from (
  select customer_public_id
  from detail_with_age
  ${whereClause}
  group by customer_public_id
)`;
    } else {
      sql = `${cteBlock}
select count(*) as count
from detail_with_age
${whereClause}`;
    }

    const rows = await ctx.integrations.snowflake_sso_v2.query(
      sql,
      CountSchema,
      params,
      { label: "Column Wallet detail count (CDC + age)" }
    );

    return { count: rows[0]?.COUNT ?? 0 };
  },
});
