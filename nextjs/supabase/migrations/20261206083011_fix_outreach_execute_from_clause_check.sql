-- Fix FROM-clause extraction in outreach_execute so PostgreSQL greedy regex
-- stops cleanly at the leftmost SQL clause keyword before splitting comma joins.
create or replace function public.outreach_execute(
  p_query text,
  p_params jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  v_len integer;
  v_pos integer := 1;
  v_ch text;
  v_in_quote boolean := false;
  v_digits text;
  v_idx integer;
  v_count integer;
  v_param jsonb;
  v_type text;
  v_value text;
  v_num numeric;
  v_literal text;
  v_query text := '';
  v_stripped text := '';
  v_ctes text[] := array[]::text[];
  v_allowed_tables constant text[] := array[
    'outreach_contacts',
    'outreach_messages',
    'outreach_events',
    'outreach_preference_tokens'
  ];
  v_allowed_functions constant text[] := array[
    -- SQL clauses / table names that can directly precede '('
    'in', 'values', 'exists', 'not', 'and', 'or', 'as', 'where', 'on',
    'when', 'then', 'else', 'case', 'select', 'set',
    'outreach_contacts', 'outreach_messages', 'outreach_events', 'outreach_preference_tokens',
    -- Built-in scalar/aggregate functions used by outreach queries
    'count', 'coalesce', 'now', 'timezone',
    -- Outreach business functions (never outreach_execute itself)
    'outreach_apply_unsubscribe',
    'outreach_attach_draft',
    'outreach_claim_send',
    'outreach_confirm_resubscribe',
    'outreach_import_contact',
    'outreach_import_existing_draft',
    'outreach_prepare_message',
    'outreach_preview_confirmation',
    'outreach_record_inbound',
    'outreach_request_resubscribe',
    'outreach_review_contact',
    'outreach_unsubscribe'
  ];
  v_match text[];
  v_from_clause text;
  v_item text;
  v_rel text;
  v_fn text;
  v_cte text;
  v_row record;
  v_rows jsonb[] := array[]::jsonb[];
begin
  if p_query is null or length(p_query) > 32768 or position(';' in p_query) > 0 then
    raise exception 'outreach_sql_invalid_statement';
  end if;
  if jsonb_typeof(coalesce(p_params, '[]'::jsonb)) <> 'array' then
    raise exception 'outreach_sql_invalid_parameters';
  end if;
  v_count := jsonb_array_length(coalesce(p_params, '[]'::jsonb));
  if v_count > 32 then
    raise exception 'outreach_sql_too_many_parameters';
  end if;

  -- Single-pass scan over p_query only: string literals in the SQL template stay
  -- intact, and substituted parameter literals are never rescanned.
  v_len := length(p_query);
  while v_pos <= v_len loop
    v_ch := substr(p_query, v_pos, 1);

    if v_in_quote then
      v_query := v_query || v_ch;
      if v_ch = '''' then
        if v_pos < v_len and substr(p_query, v_pos + 1, 1) = '''' then
          v_query := v_query || '''';
          v_pos := v_pos + 2;
          continue;
        else
          v_in_quote := false;
        end if;
      end if;
      v_pos := v_pos + 1;
      continue;
    end if;

    if v_ch = '''' then
      v_in_quote := true;
      v_query := v_query || v_ch;
      v_stripped := v_stripped || ' ';
      v_pos := v_pos + 1;
      continue;
    end if;

    if v_ch = '$' and v_pos < v_len and substr(p_query, v_pos + 1, 1) ~ '[0-9]' then
      v_digits := '';
      v_pos := v_pos + 1;
      while v_pos <= v_len and substr(p_query, v_pos, 1) ~ '[0-9]' loop
        v_digits := v_digits || substr(p_query, v_pos, 1);
        v_pos := v_pos + 1;
      end loop;

      if v_digits ~ '^0' or length(v_digits) > 9 then
        raise exception 'outreach_sql_unbound_parameter';
      end if;
      v_idx := v_digits::integer;
      if v_idx < 1 or v_idx > v_count then
        raise exception 'outreach_sql_unbound_parameter';
      end if;

      v_param := p_params -> (v_idx - 1);
      v_type := jsonb_typeof(v_param);
      if v_type = 'null' then
        v_literal := 'NULL';
      elsif v_type = 'string' then
        v_literal := quote_nullable(v_param #>> '{}');
      elsif v_type = 'number' then
        v_value := v_param #>> '{}';
        if v_value ~ '^-?[0-9]+$' then
          v_num := v_value::numeric;
          if v_num >= -2147483648 and v_num <= 2147483647 then
            v_literal := quote_nullable(v_value) || '::integer';
          elsif v_num >= -9223372036854775808 and v_num <= 9223372036854775807 then
            v_literal := quote_nullable(v_value) || '::bigint';
          else
            v_literal := quote_nullable(v_value) || '::numeric';
          end if;
        else
          v_literal := quote_nullable(v_value) || '::numeric';
        end if;
      elsif v_type = 'boolean' then
        v_literal := quote_nullable(v_param #>> '{}') || '::boolean';
      else
        v_literal := quote_nullable(v_param::text) || '::jsonb';
      end if;

      v_query := v_query || v_literal;
      v_stripped := v_stripped || ' ';
      continue;
    end if;

    v_query := v_query || v_ch;
    v_stripped := v_stripped || v_ch;
    v_pos := v_pos + 1;
  end loop;

  if v_in_quote then
    raise exception 'outreach_sql_invalid_statement';
  end if;

  -- Reject SQL comments, double-quoted identifiers, dollar-quoting, and disallowed operations/schemas.
  if v_stripped ~ '(--|/\*|\*/|"|\$)' then
    raise exception 'outreach_sql_forbidden_syntax';
  end if;

  if v_stripped ~* '\y(delete|truncate|drop|alter|create|grant|revoke|copy|execute|prepare|deallocate|do|call|reset|show|explain|vacuum|analyze|lock|listen|notify|discard|comment|security|lateral|pg_[a-z0-9_]*|information_schema|auth|storage|vault|realtime|supabase_migrations)\y' then
    raise exception 'outreach_sql_forbidden_operation';
  end if;

  if v_stripped ~* '\y(from|join)\s*\(' then
    raise exception 'outreach_sql_forbidden_relation';
  end if;

  -- Collect CTE names for WITH statements and ensure they do not shadow real tables.
  if v_stripped ~* '^\s*with\y' then
    for v_match in
      select m from regexp_matches(v_stripped, '(?:\ywith\s+|,\s*)([a-z_][a-z0-9_]*)\s+as\s*\(', 'gi') as m
    loop
      v_cte := lower(v_match[1]);
      if exists (
        select 1
        from pg_catalog.pg_class c
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'pg_catalog', 'information_schema')
          and c.relname = v_cte
      ) then
        raise exception 'outreach_sql_forbidden_relation';
      end if;
      v_ctes := array_append(v_ctes, v_cte);
    end loop;
  end if;

  -- Allowlist every function call (identifier preceding '(') in the SQL template.
  for v_match in
    select m from regexp_matches(v_stripped, '([a-z_][a-z0-9_.]*)\s*\(', 'gi') as m
  loop
    v_fn := regexp_replace(lower(v_match[1]), '^public\.', '');
    if not (v_fn = any(v_allowed_functions)) then
      raise exception 'outreach_sql_forbidden_function';
    end if;
  end loop;

  -- Allowlist every JOIN / INTO / UPDATE target relation.
  for v_match in
    select m from regexp_matches(v_stripped, '\y(?:join|into|update)\s+([a-z_][a-z0-9_.]*)', 'gi') as m
  loop
    v_rel := regexp_replace(lower(v_match[1]), '^public\.', '');
    if not (v_rel = any(v_allowed_tables)) then
      raise exception 'outreach_sql_forbidden_relation';
    end if;
  end loop;

  -- Allowlist every FROM target (including comma-separated table/CTE lists).
  for v_match in
    select m from regexp_matches(v_stripped, '\yfrom\s+([^()]+)', 'gi') as m
  loop
    v_from_clause := regexp_replace(
      v_match[1],
      '\y(where|join|inner|left|right|full|cross|group|order|limit|offset|returning|union|except|intersect|having|for|set|values|on)\y.*$',
      '',
      'i'
    );
    foreach v_item in array string_to_array(v_from_clause, ',') loop
      v_rel := substring(btrim(lower(v_item)) from '^([a-z_][a-z0-9_.]*)');
      v_rel := regexp_replace(coalesce(v_rel, ''), '^public\.', '');
      if v_rel = '' or (not (v_rel = any(v_allowed_tables)) and not (v_rel = any(v_ctes))) then
        raise exception 'outreach_sql_forbidden_relation';
      end if;
    end loop;
  end loop;

  if v_stripped ~* '^\s*(select|with)\y' then
    for v_row in execute v_query loop
      v_rows := array_append(v_rows, to_jsonb(v_row));
    end loop;
    return to_jsonb(v_rows);
  elsif v_stripped ~* '^\s*(insert|update)\y' then
    if v_stripped ~* '\yreturning\y' then
      for v_row in execute v_query loop
        v_rows := array_append(v_rows, to_jsonb(v_row));
      end loop;
      return to_jsonb(v_rows);
    else
      execute v_query;
      return '[]'::jsonb;
    end if;
  else
    raise exception 'outreach_sql_unsupported_statement';
  end if;
end;
$function$;

revoke all on function public.outreach_execute(text, jsonb) from public, anon, authenticated;
grant execute on function public.outreach_execute(text, jsonb) to service_role;
