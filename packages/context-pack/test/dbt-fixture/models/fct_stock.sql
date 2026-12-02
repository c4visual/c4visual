-- A stub of the demo's fact table bi_mart.fakt_bestand: it reads the export's source by name.
select
  STICHTAG as snapshot_date,
  MATNR as material_no,
  WERK as plant,
  MENGE as quantity,
  cast(null as numeric(15, 2)) as stock_value
from {{ source('c4v_erp_dbo', 'lagerbestand') }}
