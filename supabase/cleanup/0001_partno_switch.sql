-- ONE-TIME CLEANUP: PartSource stock is named by its PART NO (on the box, like CPH9688), not the 7-digit PROD NO (0179939).
-- PartSource PROD NOs start with 0 or 1 (0179939, 1175357). NAPA numbers (2100164, 27356) are left alone.
-- Run the PREVIEW first. Then run the CHANGE block once in the Supabase SQL editor.

-- ===== PREVIEW (read only) =====
select alias as prod_no, part_number as part_no from part_aliases where alias ~ '^[01][0-9]{6}$' and part_number ~ '[A-Za-z]' order by alias;
select alias as prod_no, part_number as linked_to from part_aliases where alias ~ '^[01][0-9]{6}$' and part_number !~ '[A-Za-z]' order by alias;
select p.part_number as prod_no, p.on_hand, m.part as part_no_to_move_to, q.on_hand as part_no_on_hand
from parts p
left join (select alias as prod, part_number as part from part_aliases where alias ~ '^[01][0-9]{6}$' and part_number ~ '[A-Za-z]') m on m.prod = p.part_number
left join parts q on q.part_number = m.part
where p.part_number ~ '^[01][0-9]{6}$'
order by p.on_hand desc, p.part_number;

-- ===== CHANGE (run once, after the preview) =====
begin;

-- 0. The three PartSource filters linked to a NAPA number: link the PROD NO to its PART NO, and keep the NAPA number grouped with it.
insert into part_aliases (alias, part_number, created_by) values
  ('1175357', 'CCH10855', 'cleanup 0001'), ('2100164', 'CCH10855', 'cleanup 0001'),
  ('1175424', 'PRS99527', 'cleanup 0001'), ('2100514', 'PRS99527', 'cleanup 0001')
on conflict (alias) do update set part_number = excluded.part_number;

-- 1. Every PartSource PROD NO -> PART NO link.
create temp table pmap on commit drop as
  select alias as prod, part_number as part from part_aliases where alias ~ '^[01][0-9]{6}$' and part_number ~ '[A-Za-z]';

-- 2. Stock under a PROD NO where the PART NO row already exists: add the count to it and move its history.
create temp table prod_into_part on commit drop as
  select p.id as prod_id, q.id as part_id
  from parts p join pmap m on m.prod = p.part_number join parts q on q.part_number = m.part
  where p.part_number ~ '^[01][0-9]{6}$' and q.id <> p.id;
update parts q set on_hand = q.on_hand + sub.add_qty
  from (select pi.part_id, sum(p.on_hand) as add_qty from prod_into_part pi join parts p on p.id = pi.prod_id group by pi.part_id) sub
  where q.id = sub.part_id;
update stock_moves set part_id = pi.part_id from prod_into_part pi where stock_moves.part_id = pi.prod_id;
update part_quotes set part_id = pi.part_id from prod_into_part pi where part_quotes.part_id = pi.prod_id;
delete from parts where id in (select prod_id from prod_into_part);

-- 3. Stock under a PROD NO with no PART NO row yet: rename it to the PART NO.
update parts p set part_number = m.part
  from pmap m
  where p.part_number = m.prod and p.part_number ~ '^[01][0-9]{6}$'
    and not exists (select 1 from parts q where q.part_number = m.part);

commit;
