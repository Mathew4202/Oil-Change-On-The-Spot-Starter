-- ONE-TIME CLEANUP: PART NO (on the box, like CPH9688) is the filter's number, not the 7-digit PROD NO (0179939).
-- Run the PREVIEW first and check it. Then run the CHANGE block once in the Supabase SQL editor.
-- Links end up as: alias = PROD NO (7 digits), part_number = PART NO (letters and digits). Kept, so receipts can look up the PART NO.

-- ===== PREVIEW (read only) =====
-- A. Links the right way round (PROD NO as alias):
select alias as prod_no, part_number as part_no from part_aliases where alias ~ '^[0-9]{5,}$' and part_number ~ '[A-Za-z]' order by alias;
-- B. Links the wrong way round (PART NO as alias):
select alias as part_no, part_number as prod_no from part_aliases where alias ~ '[A-Za-z]' and part_number ~ '^[0-9]{5,}$' order by alias;
-- C. Stock under a 7-digit number, and where it would move to:
select p.part_number as prod_no, p.on_hand, m.part as part_no_to_move_to, q.on_hand as part_no_on_hand
from parts p
left join (
  select alias as prod, part_number as part from part_aliases where alias ~ '^[0-9]{5,}$' and part_number ~ '[A-Za-z]'
  union all
  select part_number as prod, alias as part from part_aliases where alias ~ '[A-Za-z]' and part_number ~ '^[0-9]{5,}$'
) m on m.prod = p.part_number
left join parts q on q.part_number = m.part
where p.part_number ~ '^[0-9]{5,}$'
order by p.on_hand desc, p.part_number;

-- ===== CHANGE (run once) =====
begin;

-- 1. Links the wrong way round: make the 7-digit PROD NO the alias.
create temp table rev_links on commit drop as
  select alias as part_no, part_number as prod_no from part_aliases where alias ~ '[A-Za-z]' and part_number ~ '^[0-9]{5,}$';
delete from part_aliases where alias in (select part_no from rev_links);
insert into part_aliases (alias, part_number, created_by)
  select prod_no, part_no, 'cleanup 0001' from rev_links
  on conflict (alias) do update set part_number = excluded.part_number;

-- 2. Every PROD NO -> PART NO link, in one place.
create temp table pmap on commit drop as
  select alias as prod, part_number as part from part_aliases where alias ~ '^[0-9]{5,}$' and part_number ~ '[A-Za-z]';

-- 3. Stock under a PROD NO where the PART NO row exists: add the count to the PART NO row and move its history.
create temp table prod_into_part on commit drop as
  select p.id as prod_id, q.id as part_id
  from parts p join pmap m on m.prod = p.part_number join parts q on q.part_number = m.part
  where p.part_number ~ '^[0-9]{5,}$' and q.id <> p.id;
update parts q set on_hand = q.on_hand + sub.add_qty
  from (select pi.part_id, sum(p.on_hand) as add_qty from prod_into_part pi join parts p on p.id = pi.prod_id group by pi.part_id) sub
  where q.id = sub.part_id;
update stock_moves set part_id = pi.part_id from prod_into_part pi where stock_moves.part_id = pi.prod_id;
update part_quotes set part_id = pi.part_id from prod_into_part pi where part_quotes.part_id = pi.prod_id;
delete from parts where id in (select prod_id from prod_into_part);

-- 4. Stock under a PROD NO with no PART NO row yet: rename it to the PART NO.
update parts p set part_number = m.part
  from pmap m
  where p.part_number = m.prod and p.part_number ~ '^[0-9]{5,}$'
    and not exists (select 1 from parts q where q.part_number = m.part);

commit;
