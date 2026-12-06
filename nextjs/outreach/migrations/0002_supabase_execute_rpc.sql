-- Supabase RPC adapter for the existing Drizzle outreach query templates.
-- Runtime SQL is restricted to the server-side service_role; public clients cannot execute it.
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
  v_query text := p_query;
  v_result jsonb;
  v_param jsonb;
  v_value text;
  v_literal text;
  v_type text;
  v_count integer;
  i integer;
begin
  if p_query is null or length(p_query) > 32768 or position(';' in p_query) > 0 then
    raise exception 'outreach_sql_invalid_statement';
  end if;
  if jsonb_typeof(coalesce(p_params, '[]'::jsonb)) <> 'array' then
    raise exception 'outreach_sql_invalid_parameters';
  end if;
  v_count := jsonb_array_length(coalesce(p_params, '[]'::jsonb));
  if v_count > 32 then raise exception 'outreach_sql_too_many_parameters'; end if;

  -- Descending order avoids replacing $1 inside $10; literal replace avoids
  -- regular-expression replacement escapes in user-supplied values.
  for i in reverse v_count..1 loop
    v_param := p_params -> (i - 1);
    v_type := jsonb_typeof(v_param);
    if v_type = 'null' then
      v_literal := 'NULL';
    elsif v_type = 'string' then
      v_literal := quote_nullable(v_param #>> '{}');
    elsif v_type = 'number' then
      v_value := v_param #>> '{}';
      if v_value ~ '^-?[0-9]+$' then
        v_literal := quote_nullable(v_value) || '::integer';
      else
        v_literal := quote_nullable(v_value) || '::numeric';
      end if;
    elsif v_type = 'boolean' then
      v_literal := quote_nullable(v_param #>> '{}') || '::boolean';
    else
      v_literal := quote_nullable(v_param::text) || '::jsonb';
    end if;
    v_query := replace(v_query, '$' || i::text, v_literal);
  end loop;

  if v_query ~ '\$[0-9]+\y' then raise exception 'outreach_sql_unbound_parameter'; end if;

  if v_query ~* '^\s*(select|with)\y' then
    execute 'select coalesce(jsonb_agg(to_jsonb(_outreach_row)), ''[]''::jsonb) from (' || v_query || ') as _outreach_row'
      into v_result;
    return coalesce(v_result, '[]'::jsonb);
  elsif v_query ~* '^\s*(insert|update|delete)\y' then
    if v_query ~* '\yreturning\y' then
      execute 'with _outreach_changed as (' || v_query || ') select coalesce(jsonb_agg(to_jsonb(_outreach_row)), ''[]''::jsonb) from _outreach_changed as _outreach_row'
        into v_result;
      return coalesce(v_result, '[]'::jsonb);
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
