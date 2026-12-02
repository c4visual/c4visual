-- The time spine MetricFlow needs for the project's metrics (one row per day).
select cast(day as date) as date_day
from generate_series(date '2020-01-01', date '2030-12-31', interval '1 day') as days(day)
