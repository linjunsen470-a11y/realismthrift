-- Fix outreach_execute to use single-pass placeholder scanning (avoiding
-- rescanning substituted parameter values containing $1/$99 or SQL keywords)
-- and top-level FOR ... IN EXECUTE iteration (supporting data-modifying CTEs
-- such as repairOutreachDraft while preserving ORDER BY ordering).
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

  if v_stripped ~* '^\s*(select|with)\y' then
    for v_row in execute v_query loop
      v_rows := array_append(v_rows, to_jsonb(v_row));
    end loop;
    return to_jsonb(v_rows);
  elsif v_stripped ~* '^\s*(insert|update|delete)\y' then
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
