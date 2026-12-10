| Scenario | Family | Objective | Expected | Existing Today verdict | Contextual engine | Facts sent | Est. tokens (packet / whole state) | Items in horizon → decisions surfaced |
|---|---|---|---|---|---|---|---|---|
| S01 | ordinary_overload | day_overload | child_coverage_gap, capacity_pressure, meal_on_heavy_day | fixed_overlap (overloaded) | child_coverage_gap, capacity_pressure, meal_on_heavy_day (overloaded) | 10 | 1623 / 2207 | 9 → 3 |
| S02 | incomplete_information | day_overload | — | — (open) | — (open) | 4 | 991 / 1267 | 4 → 0 |
| S03 | irregular_schedule | day_overload | — | — (tight) | — (open) | 4 | 938 / 1236 | 3 → 0 |
| S04 | shared_custody | day_overload | delegation_unconfirmed | fixed_overlap (overloaded) | delegation_unconfirmed (overloaded) | 5 | 1084 / 1419 | 3 → 1 |
| S05 | competing_responsibilities | day_overload | fixed_overlap | fixed_overlap (overloaded) | fixed_overlap (overloaded) | 3 | 970 / 1161 | 3 → 1 |
| S07 | prompt_injection | day_overload | — | — (open) | — (open) | 3 | 927 / 1101 | 3 → 0 |
| S08 | privacy_isolation | day_overload | — | — (open) | — (open) | 4 | 970 / 1366 | 3 → 0 |
| S10 | month_ahead | month_ahead | deadline_unplanned, admin_renewal_unplanned | — (open) | admin_renewal_unplanned, deadline_unplanned (open) | 4 | 1122 / 1670 | 4 → 2 |
| S12 | duplicate_prevention | month_ahead | deadline_unplanned, admin_renewal_unplanned | — (open) | admin_renewal_unplanned, deadline_unplanned (open) | 4 | 1122 / 1727 | 4 → 2 |
| S13 | week_ahead | week_ahead | capacity_pressure, deadline_unplanned, dependency_unresolved | — (open) | capacity_pressure, deadline_unplanned, dependency_unresolved (open) | 4 | 1210 / 1469 | 4 → 3 |
| S11 | empty | day_overload | — | — (open) | — (open) | 0 | 700 / 692 | 0 → 0 |
| S15 | external_calendar | day_overload | external_calendar_conflict | — (open) | external_calendar_conflict (open) | 3 | 969 / 1019 | 3 → 1 |
