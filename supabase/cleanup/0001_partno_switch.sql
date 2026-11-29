-- ONE-TIME CLEANUP: PART NO (on the box, like CPH9688) is the filter's number, not the 7-digit PROD NO (0179939).
-- Run the PREVIEW block first and check it looks right. Then run the CHANGE block once, in the Supabase SQL editor.

-- ===== PREVIEW (read only) =====
-- Links saved the wrong way round (PART NO as the alias, PROD NO as the main number):
select alias as part_no, part_number as prod_no from part_aliases where alias ~ '[A-Za-z]' and part_number ~ '^[0-9]{5,}$' order by alias;
-- Stock saved under a 7-digit PROD NO, and the PART NO it should move to:
select p.part_number as prod_no, p.on_hand, q.part_number as part_no_to_move_to, q.on_hand as part_no_on_hand
from parts p
left join part_aliases a on a.part_number = p.part_number and a.alias ~ '[A-Za-z]'
left join parts q on q.part_number = a.alias
where p.part_number ~ '^[0-9]{5,}$'
order by p.part_number;

-- ===== CHANGE (run once) =====
begin;

-- 1. Turn the reversed links round: the 7-digit PROD NO is the alias, the PART NO is the main number.
create temp table rev_links on commit drop as
  select alias as part_no, part_number as prod_no from part_aliases where alias ~ '[A-Za-z]' and part_number ~ '^[0-9]{5,}$';
delete from part_aliases where alias in (select part_no from rev_links);
insert into part_aliases (alias, part_number, created_by)
  select prod_no, part_no, 'cleanup 0001' from rev_links
  on conflict (alias) do update set part_number = excluded.part_number;

-- 2. Stock saved under a PROD NO whose PART NO row already exists: add its count to the PART NO row and move its history.
create temp table prod_into_part on commit drop as
  select p.id as prod_id, q.id as part_id
  from parts p
  join part_aliases a on a.part_number = p.part_number and a.alias ~ '[A-Za-z]'
  join parts q on q.part_number = a.alias
  where p.part_number ~ '^[0-9]{5,}$' and q.id <> p.id;
update parts q set on_hand = q.on_hand + sub.add_qty
  from (select pi.part_id, sum(p.on_hand) as add_qty from prod_into_part pi join parts p on p.id = pi.prod_id group by pi.part_id) sub
  where q.id = sub.part_id;
update stock_moves set part_id = pi.part_id from prod_into_part pi where stock_moves.part_id = pi.prod_id;
update part_quotes set part_id = pi.part_id from prod_into_part pi where part_quotes.part_id = pi.prod_id;
delete from parts where id in (select prod_id from prod_into_part);

-- 3. Stock saved under a PROD NO with no PART NO row yet: just rename it to the PART NO.
update parts p set part_number = a.alias
  from part_aliases a
  where a.part_number = p.part_number and a.alias ~ '[A-Za-z]' and p.part_number ~ '^[0-9]{5,}$'
    and not exists (select 1 from parts q where q.part_number = a.alias);

-- 4. The 7-digit numbers are no longer aliases.
delete from part_aliases where alias ~ '^[0-9]{5,}$' and part_number ~ '[A-Za-z]';

commit;
